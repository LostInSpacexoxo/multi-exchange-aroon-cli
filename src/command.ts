import { parseArgs } from "node:util";
import { type Asset, type Venue, venues } from "./markets.js";
import { cancel, disclosure, order } from "./orders.js";
import { type Interval, type ScanResult, scan } from "./scan.js";

const help = `aroon 0.1.0 — scan closed candles or preview a limit order

aroon scan [--venue NAME[,NAME...]] [--asset BTC|ETH] [--interval 1m|5m|15m|1h] [--period 25]
aroon order --venue NAME --asset BTC|ETH --side buy|sell --price PRICE --size BASE_AMOUNT
aroon cancel --venue NAME --asset BTC|ETH --receipt RECEIPT

Scans default to all venues, BTC, 1h and 25 periods. Ages count bars since the high or low.
Venues: ${venues.join(", ")}
Use --json for machine-readable output. Order and cancel default to dry runs.
Live actions require --live --confirm LIVE and environment credentials.
Limit per order: 50 quote units and 0.01 BTC or 0.1 ETH.
${disclosure}`;

const string = { type: "string" } as const;
const flag = { type: "boolean" } as const;
function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      tokens: true,
      options: {
        json: flag,
        venue: string,
        asset: string,
        interval: string,
        period: string,
        side: string,
        price: string,
        size: string,
        receipt: string,
        live: flag,
        confirm: string,
      },
    });
  } catch {
    throw new Error("Invalid options. See aroon --help");
  }
}

function table(results: ScanResult[]) {
  const rows = [
    ["VENUE", "MARKET", "BARS", "N", "UP", "DOWN", "HIGH AGE", "LOW AGE", "CLOSED (UTC) / ERROR"],
  ];
  for (const row of results) {
    rows.push([
      row.venue,
      row.symbol,
      row.interval,
      String(row.period),
      ...(row.ok
        ? [
            row.up.toFixed(2),
            row.down.toFixed(2),
            String(row.highAge),
            String(row.lowAge),
            new Date(row.closedAt).toISOString(),
          ]
        : ["-", "-", "-", "-", row.error]),
    ]);
  }
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((row) => row[i]?.length ?? 0)));
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths?.[i] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

export async function run(argv: string[], warn: (message: string) => void = console.error) {
  const [command, ...args] = argv;
  if (argv.includes("--live")) warn(disclosure);
  if (!command || command === "--help" || command === "-h") return { code: 0, output: help };
  if (command === "--version") return { code: 0, output: "0.1.0" };
  if (command !== "scan" && command !== "order" && command !== "cancel")
    throw new Error("Expected scan, order or cancel. See aroon --help");
  const { tokens, values: v } = parse(args);
  const allowed = [
    "json",
    "venue",
    "asset",
    ...(command === "scan"
      ? ["period", "interval"]
      : ["live", "confirm", ...(command === "order" ? ["price", "side", "size"] : ["receipt"])]),
  ];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option" || !allowed.includes(token.name))
      throw new Error("Invalid options for command");
    if (seen.has(token.name)) throw new Error("Repeated option");
    seen.add(token.name);
  }
  if (command === "scan") {
    if (v.period !== undefined && !/^[1-9]\d*$/.test(v.period)) throw new Error("Invalid period");
    const results = await scan({
      asset: v.asset as Asset | undefined,
      interval: v.interval as Interval | undefined,
      period: v.period === undefined ? undefined : Number(v.period),
      venues: v.venue?.split(",") as Venue[] | undefined,
    });
    return {
      code: results.every((r) => r.ok) ? 0 : 1,
      output: v.json ? JSON.stringify(results) : table(results),
    };
  }
  if (!v.asset || !v.venue) throw new Error("Specify --asset and --venue");
  const target = {
    asset: v.asset as Asset,
    venue: v.venue as Venue,
    live: v.live,
    confirm: v.confirm,
  };
  let result: Awaited<ReturnType<typeof order | typeof cancel>>;
  if (command === "order") {
    if (!v.price || !v.size || (v.side !== "buy" && v.side !== "sell"))
      throw new Error("Specify --side buy|sell, --price and --size");
    result = await order({ ...target, price: v.price, size: v.size, side: v.side });
  } else {
    if (!v.receipt) throw new Error("Specify --receipt");
    result = await cancel({ ...target, receipt: v.receipt });
  }
  const detail = Object.entries(result)
    .filter(([key]) => key !== "live")
    .map(([key, value]) => `${key}=${value}`)
    .join(" ");
  return {
    code: 0,
    output: v.json
      ? JSON.stringify(result)
      : `${result.live ? "LIVE" : "DRY RUN"} ${command} ${detail}`,
  };
}
