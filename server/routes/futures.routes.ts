import type { Express } from "express";
import { requireAuth, requireAdmin, requireInternalTask, requireUnlockedWallet, requireVerifiedUser, supabaseAdmin } from "./middleware";
import { updatePortfolioBalance, getTradingFeeRate, validateFinancialAmount } from "./helpers";
import LiveCryptoService from "../services/live-crypto-service";
import { logFinancialOperation, getClientIP, getUserAgent } from "../utils/security";
import { syncManager } from "../sync-manager";
import { futuresTimeLimitsService, FuturesTimeLimitsConfig } from "../services/futures-time-limits.service";
import { isValidProfitRatio, PROFIT_RATIO_MIN, PROFIT_RATIO_MAX } from "../../shared/futures-pnl";

export default function registerFuturesRoutes(app: Express) {
  // ─── Admin Futures Time Limits Routes ───────────────────────────────────────

  // GET /api/admin/futures-time-limits — get current time-based limits config
  app.get("/api/admin/futures-time-limits", requireAuth, requireAdmin, async (req, res) => {
    try {
      const config = await futuresTimeLimitsService.getConfigAsync();
      res.json(config);
    } catch (error) {
      res.status(500).json({ message: "Failed to get futures time limits config" });
    }
  });

  // PUT /api/admin/futures-time-limits — update time-based limits config
  app.put("/api/admin/futures-time-limits", requireAuth, requireAdmin, async (req, res) => {
    try {
      const config = req.body as FuturesTimeLimitsConfig;

      // Validation
      if (!config || typeof config !== "object") {
        return res.status(400).json({ message: "Invalid config format" });
      }

      if (!Array.isArray(config.limits) || config.limits.length === 0) {
        return res.status(400).json({ message: "Limits array cannot be empty" });
      }

      // Validate each limit
      for (const limit of config.limits) {
        if (!Number.isInteger(limit.duration) || limit.duration <= 0) {
          return res.status(400).json({
            message: `Invalid duration: ${limit.duration}. Must be a positive integer.`,
          });
        }
        if (typeof limit.minAmount !== "number" || limit.minAmount <= 0) {
          return res.status(400).json({
            message: `Invalid minAmount for duration ${limit.duration}. Must be a positive number.`,
          });
        }
        if (typeof limit.isActive !== "boolean") {
          return res.status(400).json({
            message: `Invalid isActive for duration ${limit.duration}. Must be a boolean.`,
          });
        }
        // Missing profitRatio falls back to the default for the duration.
        if (limit.profitRatio !== undefined && !isValidProfitRatio(limit.profitRatio)) {
          return res.status(400).json({
            message: `Invalid PNL % for duration ${limit.duration}. Must be a whole number from ${PROFIT_RATIO_MIN} to ${PROFIT_RATIO_MAX}.`,
          });
        }
      }

      if (typeof config.defaultMinAmount !== "number" || config.defaultMinAmount <= 0) {
        return res.status(400).json({ message: "defaultMinAmount must be a positive number" });
      }

      if (typeof config.enabled !== "boolean") {
        return res.status(400).json({ message: "enabled must be a boolean" });
      }

      const updatedConfig = await futuresTimeLimitsService.updateConfig(config);
      res.json(updatedConfig);
    } catch (error) {
      res.status(500).json({ message: "Failed to update futures time limits config" });
    }
  });

  // ─── Public Futures Time Limits Route ───────────────────────────────────────

  // GET /api/futures-time-limits — get time limits for client display (public, no auth needed)
  app.get("/api/futures-time-limits", async (req, res) => {
    try {
      const config = await futuresTimeLimitsService.getConfigAsync();
      res.json(config);
    } catch (error) {
      res.status(500).json({ message: "Failed to get futures time limits" });
    }
  });



  // PUT /api/future-trade/approve/:tradeId
  app.put("/api/future-trade/approve/:tradeId", requireAuth, requireAdmin, async (req, res) => {
    try {
      const tradeId = parseInt(req.params.tradeId);
      if (isNaN(tradeId)) {
        return res.status(400).json({ message: "Invalid trade ID" });
      }

      const { data: futureTrade, error: fetchError } = await supabaseAdmin
        .from("futures_trades")
        .select("*")
        .eq("id", tradeId)
        .single();

      if (fetchError || !futureTrade) {
        return res.status(404).json({ message: "Future trade not found" });
      }
      if (futureTrade.status !== "pending") {
        return res.status(400).json({ message: "Trade is not pending approval" });
      }

      // Get current price
      const liveCryptoService = LiveCryptoService.getInstance();
      const livePrices = await liveCryptoService.getCurrentPrices();
      const symbolKey = futureTrade.symbol.split("/")[0];
      const priceData = livePrices.find((p) => p.symbol === symbolKey);
      const currentPrice = Number(priceData?.price) || parseFloat(futureTrade.entry_price);

      const profitAmount = parseFloat(futureTrade.amount) * (parseFloat(futureTrade.profit_ratio) / 100);
      const exitPrice =
        futureTrade.side === "long"
          ? currentPrice * (1 + parseFloat(futureTrade.profit_ratio) / 100)
          : currentPrice * (1 - parseFloat(futureTrade.profit_ratio) / 100);

      // Apply trading fee
      const feeRate = await getTradingFeeRate(futureTrade.symbol);
      const feeAmount = parseFloat(futureTrade.amount) * feeRate;
      const netProfit = profitAmount - feeAmount;

      // Try update with fee columns, fall back to basic update if columns don't exist
      let updatedTrade: any = null;
      try {
        const { data, error } = await supabaseAdmin
          .from("futures_trades")
          .update({
            status: "completed",
            exit_price: exitPrice.toString(),
            profit_loss: netProfit.toString(),
            fee_amount: feeAmount.toFixed(8),
            fee_rate: feeRate.toString(),
            is_admin_approved: true,
          })
          .eq("id", tradeId)
          .eq("status", "pending")
          .select()
          .single();

        if (error) throw error;
        updatedTrade = data;
      } catch {
        const { data, error: fallbackError } = await supabaseAdmin
          .from("futures_trades")
          .update({
            status: "completed",
            exit_price: exitPrice.toString(),
            profit_loss: netProfit.toString(),
            is_admin_approved: true,
          })
          .eq("id", tradeId)
          .eq("status", "pending")
          .select()
          .single();

        if (fallbackError) {
          return res.status(500).json({ message: "Failed to update future trade" });
        }
        updatedTrade = data;
      }

      // Get and consolidate USDT portfolio
      const { data: portfolios, error: portfolioError } = await supabaseAdmin
        .from("portfolios")
        .select("available, id")
        .eq("user_id", futureTrade.user_id)
        .eq("symbol", "USDT");

      if (portfolioError) {
        return res.status(500).json({ message: "Failed to fetch portfolio" });
      }

      let currentBalance = 0;
      let existingPortfolioId: number | null = null;

      if (portfolios && portfolios.length > 0) {
        currentBalance = portfolios.reduce((sum, p) => sum + parseFloat(p.available), 0);
        existingPortfolioId = portfolios[0].id;

        if (portfolios.length > 1) {
          const duplicateIds = portfolios.slice(1).map((p) => p.id);
          await supabaseAdmin.from("portfolios").delete().in("id", duplicateIds);
        }
      }

      // Balance was already reduced by trade amount at submission (locked funds)
      // Return: tradeAmount (original stake) + netProfit (profit minus fee)
      const returnAmount = parseFloat(futureTrade.amount) + netProfit;
      const newBalance = Math.max(0, currentBalance + returnAmount);
      if (existingPortfolioId) {
        await supabaseAdmin
          .from("portfolios")
          .update({ available: newBalance.toString(), updated_at: new Date().toISOString() })
          .eq("id", existingPortfolioId);
      } else {
        await supabaseAdmin.from("portfolios").insert({
          user_id: futureTrade.user_id,
          symbol: "USDT",
          available: newBalance.toString(),
          frozen: "0",
        });
      }

      // Record fee in platform_fees (fire-and-forget)
      if (feeAmount > 0) {
        (async () => {
          try {
            await supabaseAdmin.from('platform_fees').insert({
              user_id: futureTrade.user_id,
              trade_id: tradeId,
              trade_type: 'futures',
              symbol: futureTrade.symbol,
              fee_amount: feeAmount.toFixed(8),
              fee_symbol: 'USDT',
              fee_rate: feeRate.toString(),
            });
          } catch {
            // Non-critical
          }
        })();
      }

      res.json(updatedTrade);
    } catch (error) {
      res.status(500).json({
        message: "Failed to approve future trade",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  // PUT /api/future-trade/reject/:tradeId
  app.put("/api/future-trade/reject/:tradeId", requireAuth, requireAdmin, async (req, res) => {
    try {
      const tradeId = parseInt(req.params.tradeId);
      if (isNaN(tradeId)) {
        return res.status(400).json({ message: "Invalid trade ID" });
      }

      const { rejectionReason } = req.body;

      const { data: futureTrade, error: fetchError } = await supabaseAdmin
        .from("futures_trades")
        .select("*")
        .eq("id", tradeId)
        .single();

      if (fetchError || !futureTrade) {
        return res.status(404).json({ message: "Future trade not found" });
      }
      if (futureTrade.status !== "pending") {
        return res.status(400).json({ message: "Trade is not pending approval" });
      }

      const { data: updatedTrade, error } = await supabaseAdmin
        .from("futures_trades")
        .update({
          status: "rejected",
          rejection_reason: rejectionReason || "Trade rejected by admin",
        })
        .eq("id", tradeId)
        .eq("status", "pending")  // SECURITY: Only reject if still pending (prevents double-refund)
        .select()
        .single();

      if (error || !updatedTrade) {
        return res.status(400).json({ message: "Failed to reject trade - it may have already been processed" });
      }

      // Refund user's balance
      const { data: portfolios, error: portfolioError } = await supabaseAdmin
        .from("portfolios")
        .select("available, id")
        .eq("user_id", futureTrade.user_id)
        .eq("symbol", "USDT");

      if (portfolioError) {
        return res.status(500).json({ message: "Failed to fetch portfolio" });
      }

      let currentBalance = 0;
      let existingPortfolioId: number | null = null;

      if (portfolios && portfolios.length > 0) {
        currentBalance = portfolios.reduce((sum, p) => sum + parseFloat(p.available), 0);
        existingPortfolioId = portfolios[0].id;

        if (portfolios.length > 1) {
          const duplicateIds = portfolios.slice(1).map((p) => p.id);
          await supabaseAdmin.from("portfolios").delete().in("id", duplicateIds);
        }
      }

      const refundAmount = parseFloat(futureTrade.amount);
      const newBalance = currentBalance + refundAmount;

      if (existingPortfolioId) {
        await supabaseAdmin
          .from("portfolios")
          .update({ available: newBalance.toString(), updated_at: new Date().toISOString() })
          .eq("id", existingPortfolioId);
      } else {
        await supabaseAdmin.from("portfolios").insert({
          user_id: futureTrade.user_id,
          symbol: "USDT",
          available: newBalance.toString(),
          frozen: "0",
        });
      }

      res.json(updatedTrade);
    } catch (error) {
      res.status(500).json({
        message: "Failed to reject future trade",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  });

  // POST /api/future-trade/submit
  app.post("/api/future-trade/submit", requireAuth, requireVerifiedUser, requireUnlockedWallet, async (req, res) => {
    try {
      const { symbol, side, amount, duration, profitRatio } = req.body;
      const userId = req.user.id;
      const ipAddress = getClientIP(req);
      const userAgent = getUserAgent(req);

      if (!symbol || !side || !amount || !duration) {
        return res.status(400).json({ message: "All fields are required" });
      }

      // SECURITY: Validate amount is a sane financial number
      const amountError = validateFinancialAmount(amount, "Trade amount");
      if (amountError) {
        return res.status(400).json({ message: amountError });
      }

      if (!["long", "short"].includes(side)) {
        return res.status(400).json({ message: "Invalid side. Must be long or short" });
      }

      const parsedAmount = parseFloat(amount);
      const parsedDuration = parseInt(duration);

      // Only durations in the admin list (Settings → Futures Time Limits) can
      // be traded. A duration the admin deleted is gone, whether or not the
      // time-limit restrictions are switched on.
      // IMPORTANT: Use async getConfigAsync() to ensure we get the latest config from Redis
      const timeLimitsConfig = await futuresTimeLimitsService.getConfigAsync();
      if (!timeLimitsConfig.limits.some((l) => l.duration === parsedDuration)) {
        return res.status(400).json({
          message: "This duration is no longer available. Pick another one.",
          code: 'DURATION_NOT_OFFERED',
        });
      }

      // The PNL % comes from the admin config, never from the client. The
      // client sends the % it showed the user; if the admin changed it since,
      // refuse so the user sees the new % before trading.
      const configuredProfitRatio = await futuresTimeLimitsService.getProfitRatioForDurationAsync(parsedDuration);
      if (profitRatio !== undefined && profitRatio !== null && Number(profitRatio) !== configuredProfitRatio) {
        return res.status(409).json({
          message: `The PNL for ${parsedDuration}s is now ${configuredProfitRatio}%. Check it and place the trade again.`,
          code: 'PROFIT_RATIO_CHANGED',
          profitRatio: configuredProfitRatio,
        });
      }

      // Check time-based minimum amount
      if (timeLimitsConfig.enabled) {
        // Check if duration is active (use async method to get latest config)
        const isDurationActive = await futuresTimeLimitsService.isDurationActiveAsync(parsedDuration);
        if (!isDurationActive) {
          return res.status(400).json({
            message: `Trading for ${parsedDuration} second duration is currently disabled.`,
            code: 'DURATION_DISABLED',
          });
        }

        // Check minimum amount for this duration (use async method to get latest config)
        const timeBasedMin = await futuresTimeLimitsService.getMinAmountForDurationAsync(parsedDuration);

        if (parsedAmount < timeBasedMin) {
          return res.status(400).json({
            message: `Minimum trade amount for ${parsedDuration}s duration is ${timeBasedMin} USDT`,
            code: 'BELOW_TIME_LIMIT',
            minAmount: timeBasedMin,
          });
        }
      }

      // Check balance
      const { data: portfolio, error: portfolioError } = await supabaseAdmin
        .from("portfolios")
        .select("available")
        .eq("user_id", userId)
        .eq("symbol", "USDT")
        .single();

      if (portfolioError && portfolioError.code !== "PGRST116") {
        return res.status(500).json({ message: "Database error" });
      }

      const availableBalance = portfolio ? parseFloat(portfolio.available) : 0;
      if (availableBalance < parseFloat(amount)) {
        await logFinancialOperation({
          userId,
          operation: 'FUTURES_TRADE',
          action: 'CREATE',
          amount: parseFloat(amount),
          symbol,
          details: { side, duration, profitRatio: configuredProfitRatio, reason: 'insufficient_balance' },
          ipAddress,
          userAgent,
          status: 'failure',
          errorMessage: 'Insufficient USDT balance',
        });
        return res.status(400).json({ message: "Insufficient USDT balance" });
      }

      // Get current price
      let currentPrice = 0;
      try {
        const liveCryptoService = LiveCryptoService.getInstance();
        const livePrices = await liveCryptoService.getCurrentPrices();
        const symbolKey = symbol.split("/")[0];
        const priceData = livePrices.find((p) => p.symbol === symbolKey);
        currentPrice = parseFloat(priceData?.price || "0");
      } catch {
        currentPrice = 50000;
      }

      const expiresAt = new Date(Date.now() + parseInt(duration) * 1000);

      const tradeData: any = {
        user_id: userId,
        symbol,
        side,
        amount: parseFloat(amount),
        duration: parseInt(duration),
        profit_ratio: configuredProfitRatio,
        entry_price: currentPrice,
        expires_at: expiresAt.toISOString(),
        status: "pending",
      };

      const { data, error } = await supabaseAdmin
        .from("futures_trades")
        .insert(tradeData)
        .select()
        .single();

      if (error) {
        await logFinancialOperation({
          userId,
          operation: 'FUTURES_TRADE',
          action: 'CREATE',
          amount: parseFloat(amount),
          symbol,
          details: { side, duration, profitRatio: configuredProfitRatio },
          ipAddress,
          userAgent,
          status: 'failure',
          errorMessage: error.message,
        });
        return res.status(500).json({ message: "Failed to submit future trade" });
      }

      // Lock trade amount by deducting from balance at submission time
      // This prevents over-commitment when multiple trades are placed
      const lockedBalance = availableBalance - parseFloat(amount);
      await updatePortfolioBalance(userId, "USDT", Math.max(0, lockedBalance).toString());

      // Log successful futures trade submission
      await logFinancialOperation({
        userId,
        operation: 'FUTURES_TRADE',
        action: 'CREATE',
        resourceId: data?.id,
        amount: parseFloat(amount),
        symbol,
        details: { side, duration, profitRatio: configuredProfitRatio },
        ipAddress,
        userAgent,
        status: 'success',
      });

      res.json({ message: "Future trade submitted successfully", trade: data });
    } catch (error) {
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // GET /api/future-trades
  app.get("/api/future-trades", requireAuth, async (req, res) => {
    try {
      const userId = req.user.id;
      const { status, admin } = req.query;

      let query = supabaseAdmin
        .from("futures_trades")
        .select("*")
        .order("created_at", { ascending: false });

      if (admin === "true") {
        const { data: user } = await supabaseAdmin
          .from("users")
          .select("role")
          .eq("id", userId)
          .maybeSingle();

        if (user?.role !== "admin") {
          return res.status(403).json({ message: "Admin access required" });
        }
      } else {
        query = query.eq("user_id", userId);
        query = query.or("deleted_for_user.is.null,deleted_for_user.eq.false");
      }

      if (status) {
        query = query.eq("status", status);
      }

      const { data, error } = await query;

      if (error) {
        return res.status(500).json({ message: "Failed to fetch future trades" });
      }

      res.json(data);
    } catch (error) {
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // POST /api/future-trade/complete — called when timer expires
  app.post("/api/future-trade/complete", requireAuth, async (req, res) => {
    try {
      const { tradeId } = req.body;
      const userId = req.user.id;

      if (!tradeId) {
        return res.status(400).json({ message: "Trade ID is required" });
      }

      const { data: trade, error: tradeError } = await supabaseAdmin
        .from("futures_trades")
        .select("*")
        .eq("id", tradeId)
        .eq("user_id", userId)
        .eq("status", "pending")
        .single();

      if (tradeError || !trade) {
        return res.status(404).json({ message: "Trade not found or already completed" });
      }

      // Get current price
      let currentPrice = 0;
      try {
        const liveCryptoService = LiveCryptoService.getInstance();
        const livePrices = await liveCryptoService.getCurrentPrices();
        const symbolKey = trade.symbol.split("/")[0];
        const priceData = livePrices.find((p) => p.symbol === symbolKey);
        currentPrice = parseFloat(priceData?.price || "0");
      } catch {
        currentPrice = parseFloat(trade.entry_price || "0");
      }

      // Check user status and per-user futures settings
      const { data: userData, error: userError } = await supabaseAdmin
        .from("users")
        .select("is_active, futures_trade_result")
        .eq("id", userId)
        .single();

      if (userError) {
        return res.status(500).json({ message: "Failed to fetch user data" });
      }

      // Check balance
      const { data: portfolio, error: portfolioError } = await supabaseAdmin
        .from("portfolios")
        .select("available")
        .eq("user_id", userId)
        .eq("symbol", "USDT")
        .single();

      if (portfolioError && portfolioError.code !== "PGRST116") {
        return res.status(500).json({ message: "Database error" });
      }

      const availableBalance = portfolio ? parseFloat(portfolio.available) : 0;
      const tradeAmount = parseFloat(trade.amount);

      let profitLoss = 0;
      let isWin = false;
      let exitPrice = currentPrice;

      // Determine outcome: forced result (admin override) takes absolute priority
      const forcedResult = userData.futures_trade_result; // null, 'win', or 'loss'
      let shouldWin: boolean;

      if (forcedResult === 'win') {
        shouldWin = true;
      } else if (forcedResult === 'loss') {
        shouldWin = false;
      } else if (availableBalance < tradeAmount) {
        // Insufficient balance loses (only for non-forced users)
        shouldWin = false;
      } else {
        // Default: use is_active flag
        shouldWin = userData.is_active !== false;
      }

      if (!shouldWin) {
        const lossPercentage = trade.profit_ratio / 100;
        profitLoss = -(tradeAmount * lossPercentage);
        isWin = false;
        const priceChange = (Math.random() - 0.5) * 0.02;
        exitPrice =
          trade.side === "long"
            ? currentPrice * (1 - Math.abs(priceChange))
            : currentPrice * (1 + Math.abs(priceChange));
      } else {
        const profitPercentage = trade.profit_ratio / 100;
        profitLoss = tradeAmount * profitPercentage;
        isWin = true;
        const priceChange = (Math.random() - 0.5) * 0.02;
        exitPrice =
          trade.side === "long"
            ? currentPrice * (1 + Math.abs(priceChange))
            : currentPrice * (1 - Math.abs(priceChange));
      }

      // Apply trading fee (added to losses, subtracted from wins)
      const feeRate = await getTradingFeeRate(trade.symbol);
      const feeAmount = tradeAmount * feeRate;
      const netProfitLoss = isWin ? profitLoss - feeAmount : profitLoss;

      // Balance was already reduced by tradeAmount at submission time (locked funds).
      // Now return: tradeAmount (original stake) + netProfitLoss (profit minus fee, or negative for loss)
      const returnAmount = tradeAmount + netProfitLoss;
      const newBalance = Math.max(0, availableBalance + returnAmount);

      // For display: balance_before should show what user had BEFORE placing the trade
      const balanceBeforeTrade = availableBalance + tradeAmount;

      // CRITICAL: Update trade status FIRST, before touching balance.
      // This prevents double-deduction if the request is retried (trade won't be "pending" anymore).
      let statusUpdateSuccess = false;
      try {
        const { error } = await supabaseAdmin
          .from("futures_trades")
          .update({
            status: "completed",
            exit_price: exitPrice.toString(),
            profit_loss: netProfitLoss.toString(),
            final_result: isWin ? 'win' : 'loss',
            final_profit: Math.abs(netProfitLoss).toString(),
            fee_amount: feeAmount.toFixed(8),
            fee_rate: feeRate.toString(),
            trade_intervals: { balance_before: balanceBeforeTrade, balance_after: newBalance },
          })
          .eq("id", tradeId)
          .eq("status", "pending");
        if (!error) statusUpdateSuccess = true;
      } catch {
        // columns might not exist
      }

      // Fallback: update without fee/intervals columns if they don't exist
      if (!statusUpdateSuccess) {
        const { error: fallbackError } = await supabaseAdmin
          .from("futures_trades")
          .update({
            status: "completed",
            exit_price: exitPrice.toString(),
            profit_loss: netProfitLoss.toString(),
            final_result: isWin ? 'win' : 'loss',
            final_profit: Math.abs(netProfitLoss).toString(),
          })
          .eq("id", tradeId)
          .eq("status", "pending"); // Only update if still pending

        if (fallbackError) {
          return res.status(500).json({ message: "Failed to complete trade" });
        }
      }

      // Now that trade is marked completed, safely update balance
      await updatePortfolioBalance(userId, "USDT", newBalance.toString());

      // Record fee in platform_fees (fire-and-forget, non-critical)
      if (feeAmount > 0) {
        (async () => {
          try {
            await supabaseAdmin.from('platform_fees').insert({
              user_id: userId,
              trade_id: trade.id,
              trade_type: 'futures',
              symbol: trade.symbol,
              fee_amount: feeAmount.toFixed(8),
              fee_symbol: 'USDT',
              fee_rate: feeRate.toString(),
            });
          } catch {
            // Non-critical
          }
        })();
      }

      res.json({
        message: "Trade completed successfully",
        isWin,
        finalProfitLoss: netProfitLoss,
        exitPrice: currentPrice,
        feeAmount,
        feeRate,
        balanceBefore: balanceBeforeTrade,
        balanceAfter: newBalance,
      });
    } catch (error) {
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // POST /api/admin/delete-futures-trade-history
  app.post("/api/admin/delete-futures-trade-history", requireAuth, requireAdmin, async (req, res) => {
    try {
      const { userId } = req.body;
      if (!userId) {
        return res.status(400).json({ message: "User ID is required" });
      }

      const { error } = await supabaseAdmin
        .from("futures_trades")
        .update({ deleted_for_user: true })
        .eq("user_id", userId);

      if (error) {
        return res.status(500).json({ message: "Failed to delete futures trade history" });
      }

      syncManager.syncTradesDeleted(userId);
      res.json({ message: "Futures trade history deleted successfully" });
    } catch (error) {
      res.status(500).json({ message: "Internal server error" });
    }
  });

  // POST /api/future-trades/process-expired — admin or scheduled task
  app.post("/api/future-trades/process-expired", requireInternalTask, async (req, res) => {
    try {
      const { data: expiredTrades, error: fetchError } = await supabaseAdmin
        .from("futures_trades")
        .select("*")
        .eq("status", "pending")
        .lt("expires_at", new Date().toISOString());

      if (fetchError) {
        return res.status(500).json({ message: "Database error" });
      }

      if (!expiredTrades || expiredTrades.length === 0) {
        return res.json({ processed: 0, message: "No expired trades found" });
      }

      let processedCount = 0;

      for (const trade of expiredTrades) {
        try {
          let currentPrice = 0;
          try {
            const liveCryptoService = LiveCryptoService.getInstance();
            const livePrices = await liveCryptoService.getCurrentPrices();
            const symbolKey = trade.symbol.split("/")[0];
            const priceData = livePrices.find((p) => p.symbol === symbolKey);
            currentPrice = parseFloat(priceData?.price || "0");
          } catch {
            currentPrice = parseFloat(trade.entry_price || "0");
          }

          const { data: userData, error: userError } = await supabaseAdmin
            .from("users")
            .select("is_active, futures_trade_result")
            .eq("id", trade.user_id)
            .single();

          if (userError) continue;

          const { data: portfolio, error: portfolioError } = await supabaseAdmin
            .from("portfolios")
            .select("available")
            .eq("user_id", trade.user_id)
            .eq("symbol", "USDT")
            .single();

          if (portfolioError && portfolioError.code !== "PGRST116") continue;

          const availableBalance = portfolio ? parseFloat(portfolio.available) : 0;

          let profitLoss = 0;
          let isWin = false;
          let exitPrice = currentPrice;

          // Determine outcome: forced result (admin override) takes absolute priority
          const forcedResult = userData.futures_trade_result;
          let shouldWin: boolean;

          if (forcedResult === 'win') {
            shouldWin = true;
          } else if (forcedResult === 'loss') {
            shouldWin = false;
          } else if (availableBalance < trade.amount) {
            // Insufficient balance loses (only for non-forced users)
            shouldWin = false;
          } else {
            shouldWin = userData.is_active !== false;
          }

          if (!shouldWin) {
            const lossPercentage = trade.profit_ratio / 100;
            profitLoss = -(trade.amount * lossPercentage);
            isWin = false;
            const priceChange = (Math.random() - 0.5) * 0.02;
            exitPrice =
              trade.side === "long"
                ? currentPrice * (1 - Math.abs(priceChange))
                : currentPrice * (1 + Math.abs(priceChange));
          } else {
            const profitPercentage = trade.profit_ratio / 100;
            profitLoss = trade.amount * profitPercentage;
            isWin = true;
            const priceChange = (Math.random() - 0.5) * 0.02;
            exitPrice =
              trade.side === "long"
                ? currentPrice * (1 + Math.abs(priceChange))
                : currentPrice * (1 - Math.abs(priceChange));
          }

          // Apply trading fee (added to losses, subtracted from wins)
          const feeRate = await getTradingFeeRate(trade.symbol);
          const feeAmount = trade.amount * feeRate;
          const netProfitLoss = shouldWin ? profitLoss - feeAmount : profitLoss;

          // Balance was already reduced by trade.amount at submission (locked funds)
          const returnAmount = trade.amount + netProfitLoss;
          const newBalance = Math.max(0, availableBalance + returnAmount);

          // For display: balance_before should show what user had BEFORE placing the trade
          const balanceBeforeTrade = availableBalance + trade.amount;

          // CRITICAL: Update trade status FIRST to prevent double-deduction on retry
          let statusOk = false;
          try {
            const { error } = await supabaseAdmin
              .from("futures_trades")
              .update({
                status: "completed",
                exit_price: exitPrice,
                profit_loss: netProfitLoss,
                final_result: isWin ? 'win' : 'loss',
                final_profit: Math.abs(netProfitLoss),
                fee_amount: feeAmount.toFixed(8),
                fee_rate: feeRate.toString(),
                trade_intervals: { balance_before: balanceBeforeTrade, balance_after: newBalance },
              })
              .eq("id", trade.id)
              .eq("status", "pending");
            if (!error) statusOk = true;
          } catch {
            // fallback without fee columns
          }

          if (!statusOk) {
            await supabaseAdmin
              .from("futures_trades")
              .update({
                status: "completed",
                exit_price: exitPrice,
                profit_loss: netProfitLoss,
                final_result: isWin ? 'win' : 'loss',
                final_profit: Math.abs(netProfitLoss),
              })
              .eq("id", trade.id)
              .eq("status", "pending");
          }

          // Now safely update balance after trade is marked completed
          await updatePortfolioBalance(trade.user_id, "USDT", newBalance.toString());

          // Record fee in platform_fees (fire-and-forget, non-critical)
          if (feeAmount > 0) {
            (async () => {
              try {
                await supabaseAdmin.from('platform_fees').insert({
                  user_id: trade.user_id,
                  trade_id: trade.id,
                  trade_type: 'futures',
                  symbol: trade.symbol,
                  fee_amount: feeAmount.toFixed(8),
                  fee_symbol: 'USDT',
                  fee_rate: feeRate.toString(),
                });
              } catch {
                // Non-critical
              }
            })();
          }

          processedCount++;
        } catch {
          continue;
        }
      }

      res.json({
        processed: processedCount,
        message: `Successfully processed ${processedCount} expired trades`,
      });
    } catch (error) {
      res.status(500).json({ message: "Internal server error" });
    }
  });
}
