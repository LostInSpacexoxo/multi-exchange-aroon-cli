import assert from "node:assert/strict";
import test from "node:test";
import { aroon } from "../src/aroon.js";

const candles = [1, 2, 3, 4, 5].map((x, i) => ({ openTime: i * 60_000, high: x + 1, low: x }));
test("N intervals include both endpoints and exclude the open candle", () => {
  assert.deepEqual(aroon(candles, 3, 60_000, 240_000), {
    up: 100,
    down: 0,
    highAge: 0,
    lowAge: 3,
    closedAt: 240_000,
  });
  const falling = candles.map((c) => ({ ...c, high: 10 - c.low, low: 10 - c.high }));
  assert.deepEqual(aroon(falling.reverse(), 3, 60_000, 299_999), {
    up: 0,
    down: 100,
    highAge: 3,
    lowAge: 0,
    closedAt: 240_000,
  });
});
test("latest ties win and intermediate values retain precision", () => {
  const tied = candles.map((c) => ({ ...c, high: 10, low: 1 }));
  tied[3] = { openTime: 180_000, high: 8, low: 3 };
  assert.deepEqual(aroon(tied, 3, 60_000, 240_000), {
    up: 200 / 3,
    down: 200 / 3,
    highAge: 1,
    lowAge: 1,
    closedAt: 240_000,
  });
});
test("rejects malformed, gapped, duplicate, short and stale windows", () => {
  for (const rows of [
    candles.slice(1),
    candles.slice(0, 3),
    candles.with(1, { openTime: 0, high: 2, low: 1 }),
    candles.with(2, { openTime: 120_000, high: NaN, low: 1 }),
    candles.with(2, { openTime: 120_000, high: 2, low: 3 }),
  ]) {
    assert.throws(() => aroon(rows, 3, 60_000, 240_000));
  }
  for (const period of [0, 1.5, -1, NaN])
    assert.throws(() => aroon(candles, period, 60_000, 240_000));
  assert.throws(() => aroon(candles, 2, 60_000, 420_000));
});
