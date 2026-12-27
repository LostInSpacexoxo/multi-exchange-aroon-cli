export const venues = Object.freeze([
  "gateio",
  "kucoin",
  "coinbase",
  "hyperliquid",
  "kraken",
  "htx",
  "binance",
  "bybit",
  "okx",
  "bitget",
] as const);
export type Venue = (typeof venues)[number];
export type Asset = "BTC" | "ETH";
export const network = { timeout: 10000, maxRedirects: 0 };

export function market(venue: Venue, asset: Asset): string {
  if (!venues.includes(venue) || (asset !== "BTC" && asset !== "ETH"))
    throw new Error("Unsupported venue or asset");
  switch (venue) {
    case "gateio":
      return `${asset}_USDT`;
    case "kucoin":
    case "okx":
      return `${asset}-USDT`;
    case "coinbase":
      return `${asset}-USD`;
    case "hyperliquid":
      return asset;
    case "kraken":
      return asset === "BTC" ? "XBTUSD" : "ETHUSD";
    case "htx":
      return `${asset.toLowerCase()}usdt`;
    default:
      return `${asset}USDT`;
  }
}
