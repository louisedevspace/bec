import { pgTable, text, serial, decimal, timestamp, boolean, integer, json, uuid } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  fullName: text("full_name"),
  creditScore: decimal("credit_score", { precision: 5, scale: 2 }).default("0.60"),
  isVerified: boolean("is_verified").default(false),
  isActive: boolean("is_active").default(true),
  role: text("role").notNull().default('user'),
  displayId: text("display_id"),
  profilePicture: text("profile_picture"),
  phone: text("phone"),
  futuresMinAmount: decimal("futures_min_amount", { precision: 20, scale: 8 }).default("50"),
  futuresTradeResult: text("futures_trade_result"),
  walletLocked: boolean("wallet_locked").default(false),
  referralCode: text("referral_code").unique(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const appSettings = pgTable("app_settings", {
  id: integer("id").primaryKey().default(1),
  exchangeName: text("exchange_name").notNull().default("Exchange"),
  accentTheme: text("accent_theme").notNull().default("amber"),
  navVisibility: json("nav_visibility").notNull().default({}),
  logoUpdatedAt: timestamp("logo_updated_at"), // null = using the bundled default logo
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

export const depositAddresses = pgTable("deposit_addresses", {
  id: serial("id").primaryKey(),
  assetSymbol: text("asset_symbol").notNull().unique(),
  address: text("address").notNull(),
  network: text("network").notNull().default("mainnet"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"), // References auth.users(id)
});

export const portfolios = pgTable("portfolios", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(),
  available: decimal("available", { precision: 20, scale: 8 }).default("0"),
  frozen: decimal("frozen", { precision: 20, scale: 8 }).default("0"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  type: text("type").notNull(), // deposit, withdraw, trade, convert
  symbol: text("symbol").notNull(),
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  feeAmount: decimal("fee_amount", { precision: 20, scale: 8 }).default("0"),
  feeSymbol: text("fee_symbol"),
  feeRate: decimal("fee_rate", { precision: 10, scale: 8 }),
  netAmount: decimal("net_amount", { precision: 20, scale: 8 }),
  status: text("status").notNull(), // pending, completed, failed
  txHash: text("tx_hash"),
  address: text("address"),
  metadata: json("metadata"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const trades = pgTable("trades", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(), // BTC/USDT
  side: text("side").notNull(), // buy, sell, long, short
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  price: decimal("price", { precision: 20, scale: 8 }),
  feeAmount: decimal("fee_amount", { precision: 20, scale: 8 }).default("0"),
  feeSymbol: text("fee_symbol"),
  feeRate: decimal("fee_rate", { precision: 10, scale: 8 }),
  status: text("status").notNull(), // pending, filled, cancelled
  expiresAt: timestamp("expires_at"),
  deletedForUser: boolean("deleted_for_user").default(false), // Soft delete for user view
  rejectionReason: text("rejection_reason"), // Admin rejection reason
  createdAt: timestamp("created_at").defaultNow(),
});

export const futuresTrades = pgTable("futures_trades", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(), // BTC/USDT
  side: text("side").notNull(), // long, short
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  duration: integer("duration").notNull(), // 60, 120, 180, 240, 360, 480, 600 seconds
  profitRatio: integer("profit_ratio").notNull(), // 30, 40, 50, 60, 70, 80, 100 percent
  status: text("status").notNull().default("pending_approval"), // pending_approval, approved, rejected, active, completed, cancelled
  adminApproved: boolean("admin_approved").default(false),
  adminNotes: text("admin_notes"),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at").defaultNow(),
  approvedAt: timestamp("approved_at"),
  expiresAt: timestamp("expires_at"),
  completedAt: timestamp("completed_at"),
  finalResult: text("final_result"), // win, loss
  finalProfit: decimal("final_profit", { precision: 20, scale: 8 }), // actual profit/loss amount
  tradeIntervals: json("trade_intervals"), // store interval data for loss simulation
});

export const stakingPositions = pgTable("staking_positions", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(),
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  apy: decimal("apy", { precision: 5, scale: 2 }).notNull(),
  duration: integer("duration").notNull(), // days — nominal APY-tier duration for flexible positions
  type: text("type").notNull().default("fixed"), // fixed | flexible — flexible can be unstaked any time
  startDate: timestamp("start_date").defaultNow(),
  endDate: timestamp("end_date").notNull(),
  status: text("status").notNull(), // active, completed, pending_approval
  productId: integer("product_id"), // references staking_products.id — nullable: historical positions predate this column and some paths create positions without a matching product row
});

// User Staking Limits — per-user overrides for staking amounts & durations
export const userStakingLimits = pgTable("user_staking_limits", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),           // specific user ID
  maxStakeAmount: decimal("max_stake_amount", { precision: 20, scale: 8 }), // max single stake
  maxTotalStaked: decimal("max_total_staked", { precision: 20, scale: 8 }), // max total active staked
  maxDuration: integer("max_duration"),        // max staking duration in days
  minStakeAmount: decimal("min_stake_amount", { precision: 20, scale: 8 }), // min single stake
  isEnabled: boolean("is_enabled").notNull().default(true), // allow/block staking for this user
  notes: text("notes"),                        // admin notes
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),               // admin user ID
});

// Staking Products — admin-configurable staking product list
export const stakingProducts = pgTable("staking_products", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(), // e.g. "7 Days", "30 Days", "Flexible"
  duration: integer("duration").notNull(), // days — nominal duration flexible products use for APY display only
  apy: decimal("apy", { precision: 5, scale: 2 }).notNull(), // e.g. 0.50, 4.00
  apyMax: decimal("apy_max", { precision: 5, scale: 2 }), // optional upper bound — when set, product APY is a range [apy, apyMax]; null = single fixed rate (unchanged behavior)
  type: text("type").notNull().default("fixed"), // fixed | flexible
  minAmount: decimal("min_amount", { precision: 20, scale: 8 }).notNull(),
  maxAmount: decimal("max_amount", { precision: 20, scale: 8 }).notNull(),
  isEnabled: boolean("is_enabled").notNull().default(true),
  sortOrder: integer("sort_order").default(0),
  maxParticipants: integer("max_participants"), // null = unlimited
  requiresApproval: boolean("requires_approval").notNull().default(false), // true = Book flow — new positions start as pending_approval instead of active
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const loanApplications = pgTable("loan_applications", {
  id: serial("id").primaryKey(),
  user_id: text("user_id").notNull(),
  amount: decimal("amount", { precision: 20, scale: 2 }).notNull(),
  purpose: text("purpose").notNull(),
  duration: integer("duration").notNull(), // days
  monthlyIncome: decimal("monthly_income", { precision: 20, scale: 2 }),
  status: text("status").notNull(), // pending, approved, rejected
  documents: json("documents"), // file paths
  createdAt: timestamp("created_at").defaultNow(),
});

// Trading Pairs — admin-configurable trading pair list
export const tradingPairs = pgTable("trading_pairs", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull().unique(), // e.g. "BTC/USDT"
  baseAsset: text("base_asset").notNull(), // e.g. "BTC"
  quoteAsset: text("quote_asset").notNull(), // e.g. "USDT"
  isEnabled: boolean("is_enabled").notNull().default(true),
  minTradeAmount: decimal("min_trade_amount", { precision: 20, scale: 8 }).default("0.0001"),
  maxTradeAmount: decimal("max_trade_amount", { precision: 20, scale: 8 }).default("100"),
  tradingFee: decimal("trading_fee", { precision: 5, scale: 4 }).default("0.001"), // 0.1%
  sortOrder: integer("sort_order").default(0),
  pairType: text("pair_type").notNull().default("spot"), // spot, futures, both
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// User Trading Limits — per-user or per-pair overrides for min/max trade amounts
export const userTradingLimits = pgTable("user_trading_limits", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),        // '*' = global default for all users
  symbol: text("symbol").notNull(),          // '*' = all pairs, or specific pair like 'BTC/USDT'
  tradeType: text("trade_type").notNull().default("both"), // spot, futures, both
  minAmount: decimal("min_amount", { precision: 20, scale: 8 }).default("0"),
  maxAmount: decimal("max_amount", { precision: 20, scale: 8 }).default("1000000"),
  isEnabled: boolean("is_enabled").notNull().default(true), // allow/block this user from trading this pair
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const cryptoPrices = pgTable("crypto_prices", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  price: decimal("price", { precision: 20, scale: 8 }).notNull(),
  change24h: decimal("change24h", { precision: 10, scale: 4 }),
  volume24h: decimal("volume24h", { precision: 20, scale: 2 }),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const kycVerifications = pgTable("kyc_verifications", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  fullName: text("full_name").notNull(),
  ssn: text("ssn").notNull(),
  address: text("address").notNull(),
  frontIdUrl: text("front_id_url"),
  backIdUrl: text("back_id_url"),
  selfieWithIdUrl: text("selfie_with_id_url"),
  status: text("status").default("pending"),
  submittedAt: timestamp("submitted_at").defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  rejectionReason: text("rejection_reason"),
});

export const depositRequests = pgTable("deposit_requests", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(),
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  feeAmount: decimal("fee_amount", { precision: 20, scale: 8 }).default("0"),
  feeSymbol: text("fee_symbol"),
  feeRate: decimal("fee_rate", { precision: 10, scale: 8 }),
  netAmount: decimal("net_amount", { precision: 20, scale: 8 }),
  screenshotUrl: text("screenshot_url").notNull(),
  txHash: text("tx_hash"),
  walletAddress: text("wallet_address"),
  network: text("network"),
  status: text("status").notNull().default("pending"), // pending, approved, rejected
  adminNotes: text("admin_notes"),
  rejectionReason: text("rejection_reason"),
  requireReverification: boolean("require_reverification").default(false),
  hiddenForUser: boolean("hidden_for_user").default(false),
  submittedAt: timestamp("submitted_at").defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: text("reviewed_by"), // admin user ID
  isNew: boolean("is_new").default(true),
});

// Insert schemas
export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
});

export const insertPortfolioSchema = createInsertSchema(portfolios).omit({
  id: true,
  updatedAt: true,
});

export const insertTransactionSchema = createInsertSchema(transactions).omit({
  id: true,
  createdAt: true,
});

export const insertTradeSchema = createInsertSchema(trades).omit({
  id: true,
  createdAt: true,
});

export const insertFutureTradeSchema = createInsertSchema(futuresTrades).omit({
  id: true,
  createdAt: true,
  approvedAt: true,
  expiresAt: true,
  completedAt: true,
  finalResult: true,
  finalProfit: true,
  tradeIntervals: true,
});

// Numeric fields arrive as strings from inputs but as JSON numbers when copied
// from /api/staking-products (Postgres numeric -> JSON number, e.g. apy: 0.6).
// Requiring z.string() made every stake fail with "Invalid staking data".
// Accept both, normalise to a plain decimal string, and reject NaN/negatives.
const decimalInput = (opts: { positive: boolean }) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine(
      (v) => /^(\d+\.?\d*|\.\d+)$/.test(v) && Number.isFinite(Number(v)) && (opts.positive ? Number(v) > 0 : Number(v) >= 0),
      { message: opts.positive ? "Must be a positive number" : "Must be a non-negative number" },
    )
    .transform((v) => (v.startsWith(".") ? "0" + v : v.endsWith(".") ? v.slice(0, -1) : v));

export const insertStakingPositionSchema = z.object({
  symbol: z.string().min(1),
  amount: decimalInput({ positive: true }),
  apy: decimalInput({ positive: false }),
  duration: z.coerce.number().int().positive(),
  // Previously stripped by Zod, so flexible stakes were always saved as fixed.
  type: z.enum(["fixed", "flexible"]).optional().default("fixed"),
  // Sent by older clients; the server computes end date and status itself.
  endDate: z.string().optional(),
  status: z.string().optional(),
}).transform((data) => ({
  symbol: data.symbol,
  amount: data.amount,
  apy: data.apy,
  duration: data.duration,
  type: data.type,
  end_date: data.endDate, // Transform to database field name
  status: "active",
  userId: undefined, // Add this so the server can override it
}));

export const insertUserStakingLimitSchema = createInsertSchema(userStakingLimits).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  updatedBy: true,
});

export const insertStakingProductSchema = createInsertSchema(stakingProducts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertTradingPairSchema = createInsertSchema(tradingPairs).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertUserTradingLimitSchema = createInsertSchema(userTradingLimits).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertLoanApplicationSchema = createInsertSchema(loanApplications).omit({
  id: true,
  createdAt: true,
});

export const insertCryptoPriceSchema = createInsertSchema(cryptoPrices).omit({
  id: true,
  updatedAt: true,
});

export const insertKycVerificationSchema = createInsertSchema(kycVerifications).omit({
  id: true,
  submittedAt: true,
  reviewedAt: true,
});

export const insertDepositRequestSchema = createInsertSchema(depositRequests).omit({
  id: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedBy: true,
  isNew: true,
  hiddenForUser: true,
});

// Types
export type User = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;

export type Portfolio = typeof portfolios.$inferSelect;
export type InsertPortfolio = z.infer<typeof insertPortfolioSchema>;

export type Transaction = typeof transactions.$inferSelect;
export type InsertTransaction = z.infer<typeof insertTransactionSchema>;

export type Trade = typeof trades.$inferSelect;
export type InsertTrade = z.infer<typeof insertTradeSchema>;

export type FutureTrade = typeof futuresTrades.$inferSelect;
export type InsertFutureTrade = z.infer<typeof insertFutureTradeSchema>;

export type StakingPosition = typeof stakingPositions.$inferSelect;
export type InsertStakingPosition = z.infer<typeof insertStakingPositionSchema>;

export type LoanApplication = typeof loanApplications.$inferSelect;
export type InsertLoanApplication = z.infer<typeof insertLoanApplicationSchema>;

export type CryptoPrice = typeof cryptoPrices.$inferSelect;
export type InsertCryptoPrice = z.infer<typeof insertCryptoPriceSchema>;

export type KycVerification = typeof kycVerifications.$inferSelect;
export type InsertKycVerification = z.infer<typeof insertKycVerificationSchema>;

export type TradingPair = typeof tradingPairs.$inferSelect;
export type InsertTradingPair = z.infer<typeof insertTradingPairSchema>;

export type UserTradingLimit = typeof userTradingLimits.$inferSelect;
export type InsertUserTradingLimit = z.infer<typeof insertUserTradingLimitSchema>;

export type UserStakingLimit = typeof userStakingLimits.$inferSelect;
export type InsertUserStakingLimit = z.infer<typeof insertUserStakingLimitSchema>;

export type StakingProduct = typeof stakingProducts.$inferSelect;
export type InsertStakingProduct = z.infer<typeof insertStakingProductSchema>;

export const withdrawRequests = pgTable("withdraw_requests", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  symbol: text("symbol").notNull(),
  amount: decimal("amount", { precision: 20, scale: 8 }).notNull(),
  feeAmount: decimal("fee_amount", { precision: 20, scale: 8 }).default("0"),
  feeSymbol: text("fee_symbol"),
  feeRate: decimal("fee_rate", { precision: 10, scale: 8 }),
  netAmount: decimal("net_amount", { precision: 20, scale: 8 }),
  walletAddress: text("wallet_address").notNull(), // User's wallet address
  status: text("status").notNull().default("pending"), // pending, approved, rejected
  adminScreenshotUrl: text("admin_screenshot_url"), // Screenshot provided by admin
  adminNotes: text("admin_notes"),
  rejectionReason: text("rejection_reason"),
  requireReverification: boolean("require_reverification").default(false),
  hiddenForUser: boolean("hidden_for_user").default(false),
  submittedAt: timestamp("submitted_at").defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: text("reviewed_by"), // admin user ID
  isNew: boolean("is_new").default(true),
});

export const insertWithdrawRequestSchema = createInsertSchema(withdrawRequests).omit({
  id: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedBy: true,
  isNew: true,
  hiddenForUser: true,
});

export type DepositRequest = typeof depositRequests.$inferSelect;
export type InsertDepositRequest = z.infer<typeof insertDepositRequestSchema>;
export type WithdrawRequest = typeof withdrawRequests.$inferSelect;
export type InsertWithdrawRequest = z.infer<typeof insertWithdrawRequestSchema>;

// Customer Support System - Direct Conversations
export const supportConversations = pgTable("support_conversations", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(), // User can have multiple conversations
  subject: text("subject").notNull().default(''),
  status: text("status").notNull().default('open'), // open, in_progress, resolved, closed
  priority: text("priority").notNull().default('medium'), // low, medium, high, urgent
  category: text("category").default('general'), // deposit, withdrawal, trading, account, staking, technical, security, general
  assignedTo: uuid("assigned_to"), // Admin user assigned to this ticket
  isActive: boolean("is_active").default(true), // Whether conversation is active
  lastMessageAt: timestamp("last_message_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const supportMessages = pgTable("support_messages", {
  id: serial("id").primaryKey(),
  conversationId: integer("conversation_id").notNull(),
  senderId: uuid("sender_id").notNull(), // user ID or admin ID (UUID for Supabase)
  senderType: text("sender_type").notNull(), // user, admin
  message: text("message").notNull(),
  messageType: text("message_type").notNull().default("text"), // text, image, file
  attachmentUrl: text("attachment_url"), // for file attachments
  isRead: boolean("is_read").default(false),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Insert schemas for support system
export const insertSupportConversationSchema = createInsertSchema(supportConversations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  lastMessageAt: true,
});

export const insertSupportMessageSchema = createInsertSchema(supportMessages).omit({
  id: true,
  createdAt: true,
  readAt: true,
});

// Types for support system
export type SupportConversation = typeof supportConversations.$inferSelect;
export type InsertSupportConversation = z.infer<typeof insertSupportConversationSchema>;
export type SupportMessage = typeof supportMessages.$inferSelect;
export type InsertSupportMessage = z.infer<typeof insertSupportMessageSchema>;

// ===== Referral program =====

export const referralSettings = pgTable("referral_settings", {
  id: integer("id").primaryKey().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false),
  rewardType: text("reward_type").notNull().default("fixed"), // fixed, percentage
  fixedAmount: decimal("fixed_amount", { precision: 20, scale: 8 }).notNull().default("5"),
  percentageRate: decimal("percentage_rate", { precision: 10, scale: 8 }).notNull().default("0.10"), // 0.10 = 10%
  minDepositAmount: decimal("min_deposit_amount", { precision: 20, scale: 8 }).notNull().default("0"),
  maxRewardAmount: decimal("max_reward_amount", { precision: 20, scale: 8 }), // caps percentage payouts; null = uncapped
  rewardSymbol: text("reward_symbol").notNull().default("USDT"),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

export const priceTickerSettings = pgTable("price_ticker_settings", {
  id: integer("id").primaryKey().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

export const roiCalculatorSettings = pgTable("roi_calculator_settings", {
  id: integer("id").primaryKey().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

export const walletConnectSettings = pgTable("wallet_connect_settings", {
  id: integer("id").primaryKey().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false),
  walletconnectProjectId: text("walletconnect_project_id"),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

// ===== Bank deposit requests (manual bank-transfer deposits) =====

export const bankDepositSettings = pgTable("bank_deposit_settings", {
  id: integer("id").primaryKey().default(1),
  isEnabled: boolean("is_enabled").notNull().default(false), // off until admin has configured + tested merchant accounts
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

// Admin-managed merchant/bank accounts users are shown per country
export const bankMerchantAccounts = pgTable("bank_merchant_accounts", {
  id: serial("id").primaryKey(),
  country: text("country").notNull(),
  bankName: text("bank_name").notNull(),
  accountName: text("account_name").notNull(), // beneficiary / account holder name
  accountNumber: text("account_number").notNull(),
  routingInfo: text("routing_info"), // IBAN / SWIFT / routing number, optional
  instructions: text("instructions"), // optional extra guidance shown to the user
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").default(0),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  updatedBy: text("updated_by"),
});

// User-submitted bank deposit requests — reviewed and credited manually by admin
export const bankDepositRequests = pgTable("bank_deposit_requests", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  country: text("country").notNull(),
  amountUsd: decimal("amount_usd", { precision: 20, scale: 2 }).notNull(),
  bankName: text("bank_name").notNull(), // the user's own sending bank
  merchantAccountId: integer("merchant_account_id").references(() => bankMerchantAccounts.id, { onDelete: "set null" }), // which merchant account they were shown, for admin reference
  status: text("status").notNull().default("pending"), // pending, approved, rejected
  adminNotes: text("admin_notes"),
  rejectionReason: text("rejection_reason"),
  hiddenForUser: boolean("hidden_for_user").default(false),
  submittedAt: timestamp("submitted_at").defaultNow(),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: text("reviewed_by"),
  isNew: boolean("is_new").default(true),
});

export const insertBankMerchantAccountSchema = createInsertSchema(bankMerchantAccounts).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  updatedBy: true,
});

export const insertBankDepositRequestSchema = createInsertSchema(bankDepositRequests).omit({
  id: true,
  submittedAt: true,
  reviewedAt: true,
  reviewedBy: true,
  isNew: true,
  hiddenForUser: true,
  status: true,
});

export type BankDepositSettings = typeof bankDepositSettings.$inferSelect;
export type BankMerchantAccount = typeof bankMerchantAccounts.$inferSelect;
export type InsertBankMerchantAccount = z.infer<typeof insertBankMerchantAccountSchema>;
export type BankDepositRequest = typeof bankDepositRequests.$inferSelect;
export type InsertBankDepositRequest = z.infer<typeof insertBankDepositRequestSchema>;

export const referrals = pgTable("referrals", {
  id: serial("id").primaryKey(),
  referrerId: text("referrer_id").notNull(),
  referredUserId: text("referred_user_id").notNull().unique(), // one referral record per referred user
  referralCode: text("referral_code").notNull(),
  status: text("status").notNull().default("pending"), // pending, rewarded
  rewardAmount: decimal("reward_amount", { precision: 20, scale: 8 }),
  rewardSymbol: text("reward_symbol"),
  qualifyingDepositId: integer("qualifying_deposit_id"),
  createdAt: timestamp("created_at").defaultNow(),
  rewardedAt: timestamp("rewarded_at"),
});

export const insertReferralSchema = createInsertSchema(referrals).omit({
  id: true,
  createdAt: true,
  rewardedAt: true,
});

export type ReferralSettings = typeof referralSettings.$inferSelect;
export type WalletConnectSettings = typeof walletConnectSettings.$inferSelect;
export type Referral = typeof referrals.$inferSelect;
export type InsertReferral = z.infer<typeof insertReferralSchema>;
