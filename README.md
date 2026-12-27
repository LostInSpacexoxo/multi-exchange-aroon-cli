# multi-exchange-aroon-cli

Scan BTC or ETH across ten venues without keys. The `aroon` CLI and typed ESM library report how many closed candles have elapsed since the highest high and lowest low. Orders are separate, explicit commands. This project uses the Siebly SDKs because they are easy to use and preserve each venue’s broker attribution.

**Hyperliquid disclosure.** Hyperliquid trades are perpetuals. The SDK attempts to set the `SIEBLY` referral on trading actions, including cancellation. Before placing an order it checks approval for the Siebly builder. When approved, the order includes a **0.1% builder fee** on fills. With a main wallet the SDK may attempt approval automatically in the background. API wallets cannot approve. If the check fails or approval is missing, an order can proceed without the builder. Review the [SDK behavior](https://www.npmjs.com/package/@siebly/hyperliquid-api) and [Hyperliquid builder permissions](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) before enabling live actions.

## Quick start

Use Node.js 22.20 or newer. From a checkout, `npm ci` builds the package through `prepare`.

```sh
npm ci
node dist/cli.js --help
node dist/cli.js scan
node dist/cli.js scan --asset ETH --venue kraken,coinbase --interval 15m --period 14 --json
```

Install the local package with `npm install -g .` to use the shorter `aroon` command. Scans contact public production APIs. A scan never submits orders or reads exchange credentials.

## Reading the results

The default scan covers all venues, BTC, hourly candles and a period of 25. Choose `1m`, `5m`, `15m` or `1h`, and an integer period from 1 through 200. All venues share one UTC cutoff taken at scan start. Keep the system clock synchronized.

For period N the scanner needs N + 1 consecutive closed candles, including both endpoints. It picks the most recent occurrence of each extreme. An age of zero means the latest closed candle set or matched that extreme. The [Aroon calculation](https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/aroon) gives 100 for age zero and 0 for age N.

```text
Up   = 100 × (N − highAge) / N
Down = 100 × (N − lowAge) / N
```

For example, with N = 25, a high two bars ago gives Up = 92. A low twenty bars ago gives Down = 20. The table rounds scores to two decimal places. JSON returns an array in requested venue order, with unrounded scores and `closedAt` in Unix milliseconds at the exclusive end of the last candle.

A missing, duplicate, malformed or stale bar in the window fails that venue. Successful rows have `ok: true`, failed rows have `ok: false` and an `error`. Exit codes are 0 for success, 1 for any failed venue and 2 for invalid input or an unconfirmed trading request. Diagnostics go to stderr.

| Venue | BTC market | SDK | Attribution on submission |
| --- | --- | --- | --- |
| gateio | BTC_USDT | gateio-api | Gate channel header |
| kucoin | BTC-USDT | kucoin-api | Partner ID and signature |
| coinbase | BTC-USD | coinbase-api | SDK client order ID |
| hyperliquid | BTC perpetual | @siebly/hyperliquid-api | Referral and approved builder |
| kraken | XBTUSD | @siebly/kraken-api | Broker field |
| htx | btcusdt | @siebly/htx-api | Channel code and client order ID |
| binance | BTCUSDT | binance | SDK client order ID |
| bybit | BTCUSDT | bybit-api | Referer header |
| okx | BTC-USDT | okx-api | Order tag |
| bitget | BTCUSDT | bitget-api | Channel header |

All other markets are spot. ETH uses the same quote currency and venue format, including `ETHUSD` on Kraken. Compare scores with the market type and quote currency in mind.

## Orders and cancellation

These commands preview a single good-till-canceled limit order or a single cancellation offline. Replace the receipt placeholder with the complete receipt from a successful live submission.

```sh
aroon order --venue okx --asset BTC --side buy --size 0.0002 --price 50000 --json
aroon cancel --venue okx --asset BTC --receipt '<receipt>'
```

- Both commands require **`--live --confirm LIVE`** to send requests. The CLI writes the Hyperliquid disclosure to stderr before live actions. A limit order can fill immediately. Hyperliquid orders can open or increase leveraged exposure.
- Price and base size must be positive decimals with at most eight fractional digits. The hard per-order cap is **50 quote units** for price × size, computed exactly. Size is also capped at **0.01 BTC** or **0.1 ETH**. These limits apply to the submitted order. They do not bound accumulated positions, fees or proceeds from better sell fills.
- Previews check local rules only. Exchanges enforce their own precision, minimums, account permissions and balances. An acknowledgement does not guarantee a fill or a final cancellation. If a request times out or lacks confirmation, check the venue before retrying.
- Save the returned `receipt`. It authenticates the exchange order ID for the venue, market and submitting credentials. Dry-run cancellation checks its format. Live cancellation verifies ownership before sending a request. Raw IDs and bulk cancellation are unsupported. If credentials change or the receipt is lost, manage the order directly at the exchange.

### Environment for live actions

Inject only the required environment variables through your shell or secret manager. Use trade-only permissions and disable withdrawals. Never pass credentials as command arguments.

- For each spot venue, uppercase its name and append `_API_KEY` and `_API_SECRET`, for example `KRAKEN_API_KEY` and `KRAKEN_API_SECRET`.
- KuCoin, OKX and Bitget also require `KUCOIN_API_PASSPHRASE`, `OKX_API_PASSPHRASE` or `BITGET_API_PASSPHRASE`, respectively.
- HTX requires the spot account ID in `HTX_ACCOUNT_ID`. Coinbase Advanced Trade uses the CDP key name and signing key, with literal or escaped newlines supported.
- Hyperliquid uses only `HYPERLIQUID_PRIVATE_KEY`. Prefer a dedicated API wallet. See the disclosure above.

## ESM library

```ts
import { scan, order, type ScanOptions } from "multi-exchange-aroon-cli";

const options: ScanOptions = { venues: ["gateio", "bitget"], interval: "5m" };
for (const row of await scan(options)) {
  if (row.ok) console.log(row.symbol, row.up, row.down, row.highAge, row.lowAge);
  else console.error(row.venue, row.error);
}

const preview = await order({
  venue: "bybit", asset: "ETH", side: "sell", size: "0.01", price: "3000"
});
console.log(preview.notional);
```

For local data, call `aroon(candles, period, intervalMs, now)` with `{ openTime, high, low }` bars. Both timestamps use Unix milliseconds. The optional `now` defaults to the current time. The library also exports `venues`, `maxNotional`, `disclosure` and `cancel({ venue, asset, receipt })`. Live library calls require both `live: true` and `confirm: "LIVE"`. Display `disclosure` to users before enabling them.

## Verification

```sh
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
```

The offline suite mocks HTTP and signs with temporary generated test material. Package verification uses npm and tar, checks the packed files for private paths and potential credentials, installs in a temporary directory, and exercises the CLI, ESM and strict TypeScript consumers.

`npm run test:live` skips unless `RUN_LIVE_TESTS=1`. When explicitly enabled it contacts all ten **production public** markets without keys, prints PASS or FAIL per venue and exits nonzero on any failure. It never submits orders.

MIT licensed. See [LICENSE](LICENSE).
