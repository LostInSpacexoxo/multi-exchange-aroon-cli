import { createHmac, timingSafeEqual } from "node:crypto";
import { type Asset, market, type Venue } from "./markets.js";
import { dispatch } from "./trading.js";

export const disclosure =
  "Hyperliquid perpetuals: the SDK attempts the SIEBLY referral on trading actions, checks builder approval and may automatically approve with a main wallet. Approved orders include a 0.1% Siebly builder fee. API wallets cannot approve. If approval is unconfirmed, orders can proceed without the builder.";
export const maxNotional = 50;
const scale = 100_000_000n;
interface Target {
  venue: Venue;
  asset: Asset;
}
export interface LimitOrder extends Target {
  side: "buy" | "sell";
  price: string;
  size: string;
}
export interface Cancellation extends Target {
  receipt: string;
}
export interface Consent {
  live?: boolean;
  confirm?: string;
}

function live({ live = false, confirm }: Consent) {
  if (live === false && confirm === undefined) return false;
  if (live === true && confirm === "LIVE") return true;
  throw new Error("Live actions require both --live and --confirm LIVE");
}

function decimal(value: string): bigint {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,9})(\.\d{1,8})?$/.test(value))
    throw new Error("Expected a positive decimal with at most eight fractional digits");
  const [whole, fraction = ""] = value.split(".");
  const units = BigInt(whole + fraction.padEnd(8, "0"));
  if (units === 0n) throw new Error("Price and size must be positive");
  return units;
}

function env(name: string) {
  const value = process.env[name];
  if (!value?.trim()) throw new Error(`Missing environment variable ${name}`);
  return value;
}
function credentials(venue: Venue) {
  const prefix = venue.toUpperCase();
  const wallet = venue === "hyperliquid";
  return {
    apiKey: wallet ? "" : env(`${prefix}_API_KEY`),
    apiSecret: wallet ? env("HYPERLIQUID_PRIVATE_KEY") : env(`${prefix}_API_SECRET`),
    pass: ["kucoin", "okx", "bitget"].includes(venue) ? env(`${prefix}_API_PASSPHRASE`) : "",
    account: venue === "htx" ? env("HTX_ACCOUNT_ID") : "",
  };
}
export type Credentials = ReturnType<typeof credentials>;

// Bind each receipt to the exact order and credentials without keeping a key file.
function proof(keys: Credentials, venue: Venue, symbol: string, id: string) {
  return createHmac("sha256", keys.apiSecret)
    .update(JSON.stringify(["aroon-receipt-v1", keys.apiKey, keys.account, venue, symbol, id]))
    .digest("hex");
}

export async function order({ venue, asset, side, price, size, ...consent }: LimitOrder & Consent) {
  const symbol = market(venue, asset);
  if (side !== "buy" && side !== "sell") throw new Error("Expected buy or sell");
  const quantity = decimal(size);
  if (quantity > (asset === "BTC" ? scale / 100n : scale / 10n))
    throw new Error("Base size exceeds cap");
  const product = decimal(price) * quantity;
  if (product > BigInt(maxNotional) * scale * scale)
    throw new Error("Order exceeds the 50 quote unit cap");
  const digits = String(product).padStart(17, "0");
  const notional = `${digits.slice(0, -16)}.${digits.slice(-16)}`.replace(/\.?0+$/, "");
  const plan = { venue, asset, symbol, side, price, size, notional };
  if (!live(consent)) return { ...plan, live: false as const };
  const keys = credentials(venue);
  const id = await dispatch(venue, symbol, keys, { side, price, size });
  return {
    ...plan,
    live: true as const,
    orderId: id,
    receipt: `${id}.${proof(keys, venue, symbol, id)}`,
  };
}

export async function cancel({ venue, asset, receipt, ...consent }: Cancellation & Consent) {
  const symbol = market(venue, asset);
  const match =
    typeof receipt === "string" ? /^([a-zA-Z0-9_-]{1,100})\.([0-9a-f]{64})$/.exec(receipt) : null;
  if (!match?.[1] || !match[2]) throw new Error("Expected an order receipt");
  const orderId = match[1];
  const plan = { venue, asset, symbol, orderId };
  if (!live(consent)) return { ...plan, live: false };
  const keys = credentials(venue);
  if (!timingSafeEqual(Buffer.from(proof(keys, venue, symbol, orderId)), Buffer.from(match[2])))
    throw new Error("Invalid order receipt");
  await dispatch(venue, symbol, keys, { orderId });
  return { ...plan, live: true };
}
