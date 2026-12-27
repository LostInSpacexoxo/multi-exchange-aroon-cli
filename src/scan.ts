import { SpotClient as Htx } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { SpotClient as Kraken } from "@siebly/kraken-api";
import { MainClient as Binance } from "binance";
import { RestClientV2 as Bitget } from "bitget-api";
import { RestClientV5 as Bybit } from "bybit-api";
import { CBAdvancedTradeClient as Coinbase } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { SpotClient as Kucoin } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { type Aroon, aroon, type Candle, CandleError } from "./aroon.js";
import { type Asset, market, network, type Venue, venues } from "./markets.js";

const intervals = { "1m": 1, "5m": 5, "15m": 15, "1h": 60 } as const;
export type Interval = keyof typeof intervals;

export interface ScanOptions {
  asset?: Asset;
  venues?: readonly Venue[];
  period?: number;
  interval?: Interval;
}
export type ScanResult = { venue: Venue; symbol: string; period: number; interval: Interval } & (
  | ({ ok: true } & Aroon)
  | { ok: false; error: string }
);

function bar(time: string | number, high: string | number, low: string | number, unit = 1): Candle {
  return { openTime: Number(time) * unit, high: Number(high), low: Number(low) };
}

async function read(
  venue: Venue,
  symbol: string,
  interval: Interval,
  limit: number,
  now: number,
): Promise<Candle[]> {
  const minutes = intervals[interval];
  const minuteName = { "1m": "1min", "5m": "5min", "15m": "15min", "1h": "60min" } as const;
  const bybitName = { "1m": "1", "5m": "5", "15m": "15", "1h": "60" } as const;
  const start = now - limit * minutes * 60_000;
  const startAt = Math.floor(start / 1000),
    endAt = Math.floor(now / 1000);
  switch (venue) {
    case "gateio": {
      const rows = await new Gate({}, network).getSpotCandles({
        currency_pair: symbol,
        interval,
        limit,
      });
      return rows
        .filter((r) => String(r.at(-1)) !== "false")
        .map((r) => bar(r[0], r[3], r[4], 1000));
    }
    case "kucoin": {
      const { data } = await new Kucoin({}, network).getKlines({
        symbol,
        startAt,
        endAt,
        type: interval === "1h" ? "1hour" : minuteName[interval],
      });
      return data.map((r) => bar(r[0], r[3], r[4], 1000));
    }
    case "coinbase": {
      const names = {
        "1m": "ONE_MINUTE",
        "5m": "FIVE_MINUTE",
        "15m": "FIFTEEN_MINUTE",
        "1h": "ONE_HOUR",
      } as const;
      const { candles } = await new Coinbase({}, network).getPublicProductCandles({
        product_id: symbol,
        start: String(startAt),
        end: String(endAt),
        granularity: names[interval],
        limit,
      });
      return candles.map((r) => bar(r.start, r.high, r.low, 1000));
    }
    case "hyperliquid": {
      const rows = await new Hyperliquid({}, network).getCandles({
        coin: symbol,
        interval,
        startTime: start,
        endTime: now,
      });
      return rows.filter((r) => r.T < now).map((r) => bar(r.t, r.h, r.l));
    }
    case "kraken": {
      const { result } = await new Kraken({}, network).getCandles({
        pair: symbol,
        interval: minutes,
        since: startAt,
      });
      const rows = Object.values(result).find((r) => Array.isArray(r));
      if (!rows) throw new Error();
      // Kraken always includes a final uncommitted entry.
      return rows.slice(0, -1).map((r) => bar(r[0], r[2], r[3], 1000));
    }
    case "htx": {
      const { data } = await new Htx({}, network).getKlines({
        symbol,
        period: minuteName[interval],
        size: limit,
      });
      return data.map((r) => bar(r.id, r.high, r.low, 1000));
    }
    case "binance": {
      const rows = await new Binance({}, network).getKlines({ symbol, interval, limit });
      return rows.map((r) => bar(r[0], r[2], r[3]));
    }
    case "bybit": {
      const { retCode, result } = await new Bybit({}, network).getKline({
        category: "spot",
        symbol,
        interval: bybitName[interval],
        limit,
      });
      if (retCode !== 0) throw new Error();
      return result.list.map((r) => bar(r[0], r[2], r[3]));
    }
    case "okx": {
      const rows = await new Okx({}, network).getCandles({
        instId: symbol,
        bar: interval === "1h" ? "1H" : interval,
        limit: String(limit),
      });
      return rows.filter((r) => r[8] === "1").map((r) => bar(r[0], r[2], r[3]));
    }
    case "bitget": {
      const { data } = await new Bitget({}, network).getSpotCandles({
        symbol,
        granularity: interval === "1h" ? "1h" : minuteName[interval],
        limit: String(limit),
      });
      return data.map((r) => bar(r[0], r[2], r[3]));
    }
  }
}

export async function scan({
  asset = "BTC",
  venues: selected = venues,
  period = 25,
  interval = "1h",
}: ScanOptions = {}): Promise<ScanResult[]> {
  if (!Number.isInteger(period) || period < 1 || period > 200)
    throw new Error("Period must be an integer from 1 to 200");
  if (!Object.hasOwn(intervals, interval)) throw new Error("Invalid interval");
  if (!selected.length || new Set(selected).size !== selected.length)
    throw new Error("Select distinct venues");
  const targets = selected.map((venue) => ({
    venue,
    symbol: market(venue, asset),
    period,
    interval,
  }));
  const now = Date.now();
  return Promise.all(
    targets.map(async (target): Promise<ScanResult> => {
      try {
        const rows = await read(target.venue, target.symbol, interval, period + 3, now);
        return { ...target, ok: true, ...aroon(rows, period, intervals[interval] * 60_000, now) };
      } catch (error) {
        return {
          ...target,
          ok: false,
          error: error instanceof CandleError ? error.message : "Public candle request failed",
        };
      }
    }),
  );
}
