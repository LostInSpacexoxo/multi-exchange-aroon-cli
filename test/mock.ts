import { afterEach } from "node:test";
import nock from "nock";

nock.disableNetConnect();
afterEach(() => {
  nock.cleanAll();
});
export const hyper = "https://api.hyperliquid.xyz";
export function metadata() {
  nock(hyper)
    .post("/info", { type: "allPerpMetas" })
    .reply(200, [{ universe: [{ name: "BTC", szDecimals: 5 }] }]);
  nock(hyper).post("/info", { type: "spotMeta" }).reply(200, { tokens: [], universe: [] });
  nock(hyper).post("/info", { type: "perpDexs" }).reply(200, [null]);
}
