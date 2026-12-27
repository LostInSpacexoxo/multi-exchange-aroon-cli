import assert from "node:assert/strict";
import test from "node:test";
import "./mock.js";
import nock from "nock";
import { run } from "../src/command.js";

const args = [
  "order",
  "--venue",
  "kraken",
  "--asset",
  "BTC",
  "--side",
  "sell",
  "--price",
  "23000",
  "--size",
  "0.001",
];
test("CLI previews orders without credentials and enforces consent, caps and arguments", async () => {
  const plan = await run([...args, "--json"]);
  assert.equal(plan.code, 0);
  assert.deepEqual(JSON.parse(plan.output), {
    venue: "kraken",
    asset: "BTC",
    symbol: "XBTUSD",
    side: "sell",
    price: "23000",
    size: "0.001",
    notional: "23",
    live: false,
  });
  assert.match((await run(args)).output, /DRY RUN/);
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  await assert.rejects(run([...args, "--live"], warn), /confirm/);
  assert.match(warnings.join(" "), /Hyperliquid.*SIEBLY.*0.1%/);
  await assert.rejects(run([...args, "--confirm", "LIVE"]), /live/);
  await assert.rejects(run([...args, "--price", "1"]), /Repeated/);
  await assert.rejects(run(args.with(-1, "0.003")), /cap/);
  await assert.rejects(run([...args, "--api-key", "unexpected"]), /Invalid options/);
  await assert.rejects(run(["scan", "--venue", "unknown"]));
  await assert.rejects(run(["scan", "--period", "0"]));
  await assert.rejects(run(["scan", "--live"], warn));
  await assert.rejects(run(["cancel", "--venue", "okx", "--asset", "BTC", "--receipt", "123"]));
});
test("CLI reports partial results as table and JSON with a nonzero exit", async (t) => {
  const now = Date.UTC(2026, 1, 1);
  t.mock.method(Date, "now", () => now);
  nock("https://api.binance.com")
    .get("/api/v3/klines")
    .query(true)
    .twice()
    .reply(200, [
      [now - 3600000, 1, 5, 2],
      [now - 7200000, 2, 4, 1],
    ]);
  nock("https://api.bybit.com").get("/v5/market/kline").query(true).twice().reply(503);
  const scan = ["scan", "--venue", "binance,bybit", "--period", "1"];
  const table = await run(scan);
  assert.equal(table.code, 1);
  assert.match(table.output, /UP.*DOWN.*HIGH AGE.*LOW AGE/);
  assert.match(table.output, /binance.*100\.00.*0\.00/);
  assert.match(table.output, /bybit.*failed/);
  const json = await run([...scan, "--json"]);
  assert.equal(json.code, 1);
  const [good, bad] = JSON.parse(json.output);
  assert.equal(good.up, 100);
  assert.equal(bad.ok, false);
});
