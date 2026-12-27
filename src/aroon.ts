/** All times are Unix milliseconds. */
export interface Candle {
  openTime: number;
  high: number;
  low: number;
}

export interface Aroon {
  up: number;
  down: number;
  highAge: number;
  lowAge: number;
  closedAt: number;
}

export class CandleError extends Error {}

/** Compute ages in bars. Require exactly one bar per slot in the latest closed window. */
export function aroon(
  candles: readonly Candle[],
  period: number,
  intervalMs: number,
  now = Date.now(),
): Aroon {
  if (
    ![period, intervalMs, now].every(Number.isSafeInteger) ||
    period < 1 ||
    intervalMs < 1 ||
    now < 0
  ) {
    throw new RangeError("Invalid period, interval or time");
  }
  const closedAt = now - (now % intervalMs);
  const start = closedAt - (period + 1) * intervalMs;
  const window = new Map<number, Candle>();
  for (const bar of candles) {
    if (
      !Number.isSafeInteger(bar.openTime) ||
      bar.openTime < 0 ||
      bar.openTime % intervalMs !== 0
    ) {
      throw new CandleError("Invalid candle timestamp");
    }
    if (bar.openTime < start || bar.openTime >= closedAt) continue;
    if (
      window.has(bar.openTime) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      bar.low <= 0 ||
      bar.high < bar.low
    ) {
      throw new CandleError("Duplicate or invalid candle");
    }
    window.set(bar.openTime, bar);
  }
  if (window.size !== period + 1) throw new CandleError("Missing or stale closed candles");
  let high = -Infinity,
    low = Infinity,
    highAge = 0,
    lowAge = 0;
  // Visit newest first so an equal extreme never replaces a more recent one.
  for (let age = 0; age <= period; age++) {
    const bar = window.get(closedAt - (age + 1) * intervalMs);
    if (!bar) throw new CandleError("Missing closed candle");
    if (bar.high > high) {
      high = bar.high;
      highAge = age;
    }
    if (bar.low < low) {
      low = bar.low;
      lowAge = age;
    }
  }
  return {
    up: (100 * (period - highAge)) / period,
    down: (100 * (period - lowAge)) / period,
    highAge,
    lowAge,
    closedAt,
  };
}
