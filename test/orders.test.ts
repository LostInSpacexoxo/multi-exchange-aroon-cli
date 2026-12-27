import assert from "node:assert/strict";
import test from "node:test";
import "./mock.js";
import { venues } from "../src/markets.js";
import { cancel, order } from "../src/orders.js";

const limit = {
  venue: "gateio",
  asset: "BTC",
  side: "buy",
  size: "0.001",
  price: "50000",
} as const;
test("all venues default to an offline preview, even at the exact cap", async () => {
  for (const venue of venues) {
    const plan = await order({ ...limit, venue });
    assert.equal(plan.live, false);
    assert.equal(plan.notional, "50");
    assert.equal("receipt" in plan, false);
  }
  assert.equal(
    (await order({ ...limit, size: "0.00000001", price: "0.00000001" })).notional,
    "0.0000000000000001",
  );
});
test("reject malformed decimals, excess size, excessive notional and missing consent", async () => {
  for (const price of [
    "0",
    "-1",
    "1e4",
    "Infinity",
    "NaN",
    " 5",
    "5.",
    "0.000000001",
    "50000.00000001",
  ]) {
    await assert.rejects(order({ ...limit, price }));
  }
  await assert.rejects(order({ ...limit, price: "1", size: "0.01000001" }), /size/);
  await assert.rejects(order({ ...limit, asset: "ETH", price: "1", size: "0.10000001" }), /size/);
  await assert.rejects(order({ ...limit, live: true }), /confirm/);
  await assert.rejects(order({ ...limit, confirm: "LIVE" }), /live/);
  await assert.rejects(
    cancel({ ...limit, receipt: "123", live: true, confirm: "LIVE" }),
    /receipt/,
  );
});
