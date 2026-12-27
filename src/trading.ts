import { randomUUID } from "node:crypto";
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
import { network, type Venue } from "./markets.js";
import type { Credentials, LimitOrder } from "./orders.js";

type Action = Pick<LimitOrder, "price" | "size" | "side"> | { orderId: string };

// Keep SDK-specific attribution defaults intact, including generated client IDs.
async function send(
  venue: Venue,
  symbol: string,
  keys: Credentials,
  action: Action,
): Promise<unknown> {
  const { apiKey, apiSecret, pass, account } = keys;
  const auth = { apiKey, apiSecret };
  const cancel = "orderId" in action;
  switch (venue) {
    case "gateio": {
      const client = new Gate(auth, network);
      const result = cancel
        ? await client.cancelSpotOrder({
            currency_pair: symbol,
            order_id: action.orderId,
            account: "spot",
          })
        : await client.submitSpotOrder({
            currency_pair: symbol,
            account: "spot",
            type: "limit",
            side: action.side,
            price: action.price,
            amount: action.size,
            time_in_force: "gtc",
          });
      return result.id;
    }
    case "kucoin": {
      const client = new Kucoin({ ...auth, apiPassphrase: pass }, network);
      const result = cancel
        ? await client.cancelHFOrder({ symbol, orderId: action.orderId })
        : await client.submitHFOrder({ symbol, ...action, type: "limit", clientOid: randomUUID() });
      return result.code === "200000" && result.data.orderId;
    }
    case "coinbase": {
      const client = new Coinbase({ ...auth, apiSecret: apiSecret.replace(/\\n/g, "\n") }, network);
      if (cancel) {
        const { results } = await client.cancelOrders({ order_ids: [action.orderId] });
        return results[0]?.success && results[0].order_id;
      }
      const result = await client.submitOrder({
        product_id: symbol,
        side: action.side === "buy" ? "BUY" : "SELL",
        order_configuration: {
          limit_limit_gtc: { base_size: action.size, limit_price: action.price, post_only: false },
        },
      });
      return result.success && result.success_response?.order_id;
    }
    case "hyperliquid": {
      const client = new Hyperliquid({ privateKey: apiSecret }, network);
      if (cancel) {
        const result = await client.cancelOrders({
          cancels: [{ a: symbol, o: Number(action.orderId) }],
        });
        return (
          result.status === "ok" && result.response.data.statuses[0] === "success" && action.orderId
        );
      }
      const result = await client.submitOrder({
        orders: [
          {
            a: symbol,
            b: action.side === "buy",
            p: action.price,
            s: action.size,
            r: false,
            t: { limit: { tif: "Gtc" } },
          },
        ],
      });
      if (result.status !== "ok") return;
      const status = result.response.data.statuses[0];
      if (status && !("error" in status))
        return "resting" in status ? status.resting.oid : status.filled.oid;
      return;
    }
    case "kraken": {
      const client = new Kraken(auth, network);
      if (cancel) {
        const { error, result } = await client.cancelOrder({ txid: action.orderId });
        return !error.length && result.count === 1 && action.orderId;
      }
      const { error, result } = await client.submitOrder({
        pair: symbol,
        type: action.side,
        ordertype: "limit",
        price: action.price,
        volume: action.size,
      });
      return !error.length && result.txid[0];
    }
    case "htx": {
      const client = new Htx(auth, network);
      const result = cancel
        ? await client.cancelOrderById({ orderId: action.orderId, symbol })
        : await client.submitOrder({
            "account-id": account,
            symbol,
            type: `${action.side}-limit`,
            amount: action.size,
            price: action.price,
            source: "spot-api",
          });
      return result.status === "ok" && result.data;
    }
    case "binance": {
      const client = new Binance({ api_key: apiKey, api_secret: apiSecret }, network);
      const result = cancel
        ? await client.cancelOrder({ symbol, orderId: action.orderId })
        : await client.submitNewOrder({
            symbol,
            type: "LIMIT",
            side: action.side === "buy" ? "BUY" : "SELL",
            timeInForce: "GTC",
            price: action.price,
            quantity: action.size,
          });
      return result.orderId;
    }
    case "bybit": {
      const client = new Bybit({ key: apiKey, secret: apiSecret }, network);
      const result = cancel
        ? await client.cancelOrder({ category: "spot", symbol, orderId: action.orderId })
        : await client.submitOrder({
            category: "spot",
            symbol,
            side: action.side === "buy" ? "Buy" : "Sell",
            orderType: "Limit",
            price: action.price,
            qty: action.size,
            timeInForce: "GTC",
          });
      return result.retCode === 0 && result.result.orderId;
    }
    case "okx": {
      const client = new Okx({ ...auth, apiPass: pass }, network);
      const [result] = cancel
        ? await client.cancelOrder({ instId: symbol, ordId: action.orderId })
        : await client.submitOrder({
            instId: symbol,
            tdMode: "cash",
            side: action.side,
            ordType: "limit",
            px: action.price,
            sz: action.size,
          });
      return result?.sCode === "0" && result.ordId;
    }
    case "bitget": {
      const client = new Bitget({ ...auth, apiPass: pass }, network);
      const result = cancel
        ? await client.spotCancelOrder({ symbol, orderId: action.orderId })
        : await client.spotSubmitOrder({ symbol, ...action, orderType: "limit", force: "gtc" });
      return result.code === "00000" && result.data.orderId;
    }
  }
}

export async function dispatch(
  venue: Venue,
  symbol: string,
  keys: Credentials,
  action: Action,
): Promise<string> {
  try {
    const id = await send(venue, symbol, keys, action);
    if (typeof id !== "string" && !(typeof id === "number" && Number.isSafeInteger(id) && id > 0))
      throw new Error();
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(String(id))) throw new Error();
    if ("orderId" in action && String(id) !== action.orderId) throw new Error();
    return String(id);
  } catch {
    // SDK exceptions can contain signed headers or complete request URLs.
    throw new Error(`${venue} did not confirm the request. Check order status before retrying.`);
  }
}
