// PNL percentage for each futures duration.
//
// The admin sets it per duration under Admin → Settings → Futures Time Limits.
// A win pays `amount × ratio / 100`, a loss takes the same share of the stake,
// so the ratio is capped at 100 (a loss can never be more than the stake).
// futures_trades.profit_ratio is an INTEGER column, so the ratio is a whole number.

export const PROFIT_RATIO_MIN = 1;
export const PROFIT_RATIO_MAX = 100;

// Ratios used before they became configurable; still the default for any
// duration the admin has not set.
const DEFAULT_PROFIT_RATIOS: Record<number, number> = {
  60: 30,
  120: 40,
  180: 50,
  240: 60,
  360: 70,
  480: 80,
  600: 100,
};

const FALLBACK_PROFIT_RATIO = 30;

export function getDefaultProfitRatio(duration: number): number {
  return DEFAULT_PROFIT_RATIOS[duration] ?? FALLBACK_PROFIT_RATIO;
}

export function isValidProfitRatio(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= PROFIT_RATIO_MIN &&
    value <= PROFIT_RATIO_MAX
  );
}
