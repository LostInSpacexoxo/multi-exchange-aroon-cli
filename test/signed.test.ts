import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import nock from "nock";
import type { Venue } from "../src/markets.js";
import { cancel, order } from "../src/orders.js";
import { hyper, metadata } from "./mock.js";

const live = { live: true, confirm: "LIVE", asset: "BTC" } as const;
const limit = { ...live, side: "buy", size: "0.001", price: "40000" } as const;

function configure(venue: Venue) {
  const prefix = venue.toUpperCase();
  process.env[`${prefix}_API_KEY`] = randomBytes(20).toString("hex");
  process.env[`${prefix}_API_SECRET`] = randomBytes(32).toString("base64");
  process.env[`${prefix}_API_PASSPHRASE`] = randomBytes(12).toString("hex");
  if (venue === "coinbase") {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    process.env.COINBASE_API_SECRET = privateKey.export({ format: "pem", type: "sec1" }).toString();
  }
  if (venue === "htx") process.env.HTX_ACCOUNT_ID = "123";
}

const id = "12345678";
const orderId = { orderId: id };
const okx = { code: "0", msg: "", data: [{ sCode: "0", ordId: id }] };
const bybit = { retCode: 0, result: orderId };
const bitget = { code: "00000", data: orderId };
const gate = { id };
const kucoin = { code: "200000", data: orderId };
const htx = { status: "ok", data: id };

interface Fixture {
  venue: Venue;
  host: string;
  path: string;
  placed: object;
  cancelPath: string;
  cancelled: object;
  signature: string;
  headers?: Record<string, string | RegExp>;
  fields?: RegExp[];
  delete?: boolean;
}

const fixtures: Fixture[] = [
  {
    venue: "gateio",
    host: "api.gateio.ws",
    path: "/api/v4/spot/orders",
    placed: gate,
    cancelPath: `/api/v4/spot/orders/${id}`,
    cancelled: gate,
    delete: true,
    signature: "sign",
    headers: { "x-gate-channel-id": "gateapinode" },
  },
  {
    venue: "kucoin",
    host: "api.kucoin.com",
    path: "/api/v1/hf/orders",
    placed: kucoin,
    cancelPath: `/api/v1/hf/orders/${id}`,
    cancelled: kucoin,
    delete: true,
    signature: "kc-api-sign",
    headers: { "kc-api-partner": "NODESDK", "kc-api-partner-sign": /.+/ },
  },
  {
    venue: "coinbase",
    host: "api.coinbase.com",
    path: "/api/v3/brokerage/orders",
    placed: { success: true, success_response: { order_id: id } },
    cancelPath: "/api/v3/brokerage/orders/batch_cancel",
    cancelled: { results: [{ success: true, order_id: id }] },
    signature: "authorization",
    fields: [/"client_order_id":"cbnode/],
  },
  {
    venue: "kraken",
    host: "api.kraken.com",
    path: "/0/private/AddOrder",
    placed: { error: [], result: { txid: [id] } },
    cancelPath: "/0/private/CancelOrder",
    cancelled: { error: [], result: { count: 1 } },
    signature: "api-sign",
    fields: [/broker.*AA56( |%20|\+)N84G( |%20|\+)TOOP( |%20|\+)ELJQ/],
  },
  {
    venue: "htx",
    host: "api-aws.huobi.pro",
    path: "/v1/order/orders/place",
    placed: htx,
    cancelPath: `/v1/order/orders/${id}/submitcancel`,
    cancelled: htx,
    signature: "Signature=",
    fields: [/"channel_code":"AA8568bd0c"/, /"client-order-id":"AA8568bd0c/],
  },
  {
    venue: "binance",
    host: "api.binance.com",
    path: "/api/v3/order",
    placed: orderId,
    cancelPath: "/api/v3/order",
    cancelled: orderId,
    delete: true,
    signature: "signature=",
    fields: [/newClientOrderId=x-C5MUFJUJ/],
  },
  {
    venue: "bybit",
    host: "api.bybit.com",
    path: "/v5/order/create",
    placed: bybit,
    cancelPath: "/v5/order/cancel",
    cancelled: bybit,
    signature: "x-bapi-sign",
    headers: { "x-referer": "bybitapinode" },
  },
  {
    venue: "okx",
    host: "www.okx.com",
    path: "/api/v5/trade/order",
    placed: okx,
    cancelPath: "/api/v5/trade/cancel-order",
    cancelled: okx,
    signature: "ok-access-sign",
    fields: [/"tag":"159881cb7207BCDE"/],
  },
  {
    venue: "bitget",
    host: "api.bitget.com",
    path: "/api/v2/spot/trade/place-order",
    placed: bitget,
    cancelPath: "/api/v2/spot/trade/cancel-order",
    cancelled: bitget,
    signature: "access-sign",
    headers: { "x-channel-api-code": "hbnni" },
  },
];

for (const f of fixtures)
  test(`${f.venue} signed broker attribution and receipt cancellation`, async () => {
    const { venue } = f;
    configure(venue);
    const scope = nock(`https://${f.host}`);
    const checks: boolean[] = [];
    for (const cancelling of [false, true]) {
      const request =
        cancelling && f.delete
          ? scope.delete(f.cancelPath)
          : scope.post(cancelling ? f.cancelPath : f.path);
      request.query(true).reply(200, async (request: Request) => {
        const wire = request.url + (await request.text());

        const headers = Object.fromEntries(request.headers);
        checks.push(
          f.signature.endsWith("=") ? wire.includes(f.signature) : Boolean(headers[f.signature]),
        );
        for (const [key, value] of Object.entries(f.headers ?? {})) {
          checks.push(
            typeof value === "string"
              ? headers[key] === value
              : value.test(String(headers[key] ?? "")),
          );
        }
        if (cancelling) checks.push(wire.includes(id));
        else for (const field of f.fields ?? []) checks.push(field.test(wire));
        return cancelling ? f.cancelled : f.placed;
      });
    }
    const placed = await order({ ...limit, venue });
    assert.ok(placed.live);
    assert.equal(placed.orderId, id);
    const target = { ...live, venue, receipt: placed.receipt };
    await assert.rejects(cancel({ ...target, asset: "ETH" }), /Invalid order receipt/);
    await assert.rejects(
      cancel({ ...target, receipt: placed.receipt.replace(id, "999") }),
      /Invalid order receipt/,
    );
    assert.equal((await cancel(target)).orderId, id);
    assert.ok(scope.isDone());
    assert.deepEqual(
      checks,
      checks.map(() => true),
    );
  });

test("Hyperliquid signs the referral, attaches the confirmed builder, and cancels one order", async () => {
  process.env.HYPERLIQUID_PRIVATE_KEY = `0x${randomBytes(32).toString("hex")}`;
  metadata();
  metadata();
  const scope = nock(hyper);
  scope.post("/info", { type: "userRole", user: /.+/ }).reply(200, { role: "user" });
  scope.post("/info", { type: "maxBuilderFee", user: /.+/, builder: /.+/ }).reply(200, 100);
  const actions: unknown[] = [];
  const referrals: unknown[] = [];
  scope
    .post("/exchange")
    .times(4)
    .reply(200, async (request: Request) => {
      const body = await request.json();
      const { action, signature } = body as { action: { type: string }; signature: { r: string } };
      if (signature.r) {
        if (action.type === "setReferrer") referrals.push(action);
        else actions.push(action);
      }
      if (action.type === "setReferrer") return { status: "ok", response: { type: "default" } };
      return {
        status: "ok",
        response: {
          type: action.type,
          data: { statuses: [action.type === "order" ? { resting: { oid: +id } } : "success"] },
        },
      };
    });
  const venue = "hyperliquid";
  const placed = await order({ ...limit, venue });
  assert.ok(placed.live);
  await cancel({ ...live, venue, receipt: placed.receipt });
  const referral = { type: "setReferrer", code: "SIEBLY" };
  assert.deepEqual(referrals, [referral, referral]);
  assert.deepEqual(actions, [
    {
      type: "order",
      grouping: "na",
      orders: [{ a: 0, b: true, p: "40000", s: "0.001", r: false, t: { limit: { tif: "Gtc" } } }],
      builder: { b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2", f: 100 },
    },
    { type: "cancel", cancels: [{ a: 0, o: +id }] },
  ]);
  assert.deepEqual(nock.pendingMocks(), []);
});

test("no receipt on failed exchange acknowledgements and no raw SDK errors", async () => {
  configure("bybit");
  nock("https://api.bybit.com")
    .post("/v5/order/create")
    .reply(200, { retCode: 10001, result: orderId });
  await assert.rejects(order({ ...limit, venue: "bybit" }), /did not confirm/);
  nock("https://api.bybit.com").post("/v5/order/create").reply(401, "private response detail");
  await assert.rejects(order({ ...limit, venue: "bybit" }), {
    message: "bybit did not confirm the request. Check order status before retrying.",
  });
  assert.deepEqual(nock.pendingMocks(), []);
});
