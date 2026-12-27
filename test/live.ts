import { scan } from "../src/scan.js";

if (process.env.RUN_LIVE_TESTS === "1") {
  for (const row of await scan()) {
    console.log(
      row.ok
        ? `PASS ${row.venue} ${row.symbol} up=${row.up} down=${row.down}`
        : `FAIL ${row.venue} ${row.error}`,
    );
    if (!row.ok) process.exitCode = 1;
  }
} else {
  console.log("SKIP set RUN_LIVE_TESTS=1 to read production public candles");
}
