import assert from "node:assert/strict";
import test from "node:test";
import nock from "nock";
import { venues } from "../src/markets.js";
import { scan } from "../src/scan.js";
import { hyper, metadata } from "./mock.js";

test("all ten SDKs request public hourly BTC markets and normalize the same closed window", async (t) => {
  const hour = 3600000;
  const now = Date.UTC(2026, 1, 1);
  t.mock.method(Date, "now", () => now + 1000);
  const rows = [0, 1, 2, 3].map((i) => {
    const time = now - i * hour;
    return {
      ms: String(time),
      s: String(time / 1000),
      high: String([999, 8, 9, 6][i]),
      low: String([1, 4, 3, 2][i]),
    };
  });
  const standard = rows.map(({ ms, high, low }) => [ms, "5", high, low, "5", "1", "1", "1"]);
  nock("https://api.gateio.ws")
    .get("/api/v4/spot/candlesticks")
    .query({ currency_pair: "BTC_USDT", interval: "1h", limit: 5 })
    .reply(
      200,
      rows.map(({ s, high, low }, i) => [s, "1", "5", high, low, "5", "1", String(i !== 0)]),
    );
  nock("https://api.kucoin.com")
    .get("/api/v1/market/candles")
    .query((q) => q.symbol === "BTC-USDT" && q.type === "1hour")
    .reply(200, {
      code: "200000",
      data: rows.map(({ s, high, low }) => [s, "5", "5", high, low, "1", "1"]),
    });
  nock("https://api.coinbase.com")
    .get("/api/v3/brokerage/market/products/BTC-USD/candles")
    .query((q) => q.granularity === "ONE_HOUR")
    .reply(200, { candles: rows.map((r) => ({ ...r, start: r.s })) });
  metadata();
  nock(hyper)
    .post("/info", {
      type: "candleSnapshot",
      req: { coin: "BTC", interval: "1h", startTime: now + 1000 - 5 * hour, endTime: now + 1000 },
    })
    .reply(
      200,
      rows.map((r) => ({ t: +r.ms, T: +r.ms + hour - 1, h: r.high, l: r.low })),
    );
  nock("https://api.kraken.com")
    .get("/0/public/OHLC")
    .query((q) => q.pair === "XBTUSD" && q.interval === "60")
    .reply(200, {
      error: [],
      result: {
        last: now / 1000,
        XXBTZUSD: rows.map((r) => [+r.s, "5", r.high, r.low, "5", "1", "1", 1]).reverse(),
      },
    });
  nock("https://api-aws.huobi.pro")
    .get("/market/history/kline")
    .query({ period: "60min", symbol: "btcusdt", size: 5 })
    .reply(200, {
      status: "ok",
      data: rows.map((r) => ({ id: +r.s, high: +r.high, low: +r.low })),
    });
  nock("https://api.binance.com")
    .get("/api/v3/klines")
    .query({ symbol: "BTCUSDT", interval: "1h", limit: 5 })
    .reply(200, standard);
  nock("https://api.bybit.com")
    .get("/v5/market/kline")
    .query({ category: "spot", symbol: "BTCUSDT", interval: "60", limit: 5 })
    .reply(200, { retCode: 0, result: { list: standard } });
  nock("https://www.okx.com")
    .get("/api/v5/market/candles")
    .query({ instId: "BTC-USDT", bar: "1H", limit: 5 })
    .reply(200, { code: "0", msg: "", data: standard.map((r, i) => [...r, i ? "1" : "0"]) });
  nock("https://api.bitget.com")
    .get("/api/v2/spot/market/candles")
    .query({ symbol: "BTCUSDT", granularity: "1h", limit: 5 })
    .reply(200, { code: "00000", data: standard });
  const result = await scan({ period: 2 });
  assert.deepEqual(nock.pendingMocks(), []);
  assert.deepEqual(
    result.map((r) => r.venue),
    venues,
  );
  for (const row of result) {
    assert.ok(row.ok, JSON.stringify(row));
    assert.deepEqual([row.up, row.down, row.closedAt], [50, 0, now], row.venue);
  }
});
test("venue failures are isolated and errors don't echo response content", async () => {
  const now = Math.floor(Date.now() / 60000) * 60000;
  nock("https://api.binance.com")
    .get("/api/v3/klines")
    .query({ symbol: "ETHUSDT", interval: "1m", limit: 4 })
    .reply(200, [
      [now - 60000, "3", "4", "2"],
      [now - 120000, "2", "3", "1"],
    ]);
  nock("https://www.okx.com")
    .get("/api/v5/market/candles")
    .query(true)
    .reply(503, "unexpected response detail");
  const results = await scan({
    asset: "ETH",
    venues: ["binance", "okx"],
    interval: "1m",
    period: 1,
  });
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, false],
  );
  assert.doesNotMatch(JSON.stringify(results), /unexpected response/);
});
