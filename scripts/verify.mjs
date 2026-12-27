import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "aroon-verify-"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const run = (bin, args, cwd = temp) =>
  execFileSync(bin, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const privateData = [
  /\/(?:workspace|home|Users|root|private\/var|tmp)\//i,
  /[a-z]:[\\/](?:Users|Documents and Settings)[\\/]/i,
  /-----BEGIN [^-]*PRIVATE KEY-----/,
  /\b(?:gh[pousr]_|github_pat_|npm_|sk-|AKIA)[a-zA-Z0-9_-]{16,}/,
  /\b(?:api[_-]?(?:secret|key|passphrase)|private[_-]?key|password|token|secret)["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i,
  /\b[A-Z][A-Z_]+_(?:KEY|SECRET|TOKEN|PASSWORD|PASSPHRASE)\s*=\s*[^\s$<]{5,}/,
  /https?:\/\/[^/\s]+:[^/\s]+@/,
  /\b(?:0x)?[0-9a-f]{64}\b/i,
];
try {
  run(npm, ["run", "build"], process.cwd());
  const [pack] = JSON.parse(
    run(npm, ["pack", "--ignore-scripts", "--json", "--pack-destination", temp], process.cwd()),
  );
  const tarball = join(temp, pack.filename);
  const files = run("tar", ["-tzf", tarball]).trim().split("\n");
  for (const path of files) {
    assert.match(
      path,
      /^package\/(?:LICENSE|README\.md|package\.json|dist\/[\w-]+\.(?:js|d\.ts))$/,
    );
    const contents = run("tar", ["-xOzf", tarball, path]);
    for (const pattern of privateData)
      assert.ok(!pattern.test(contents), `Potential private data in ${path}`);
    assert.ok(!contents.includes(process.cwd()), `Build path in ${path}`);
  }
  console.log(`PASS inspected ${files.length} packed files`);
  writeFileSync(join(temp, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run(npm, ["install", "--no-audit", "--no-fund", "--ignore-scripts", tarball]);
  const cli = join(temp, "node_modules", ".bin", "aroon");
  assert.match(run(cli, ["--help"]), /Hyperliquid/);
  assert.equal(run(cli, ["--version"]).trim(), "0.1.0");
  const plan = JSON.parse(
    run(cli, [
      "order",
      "--venue",
      "kucoin",
      "--asset",
      "BTC",
      "--side",
      "buy",
      "--price",
      "20000",
      "--size",
      "0.001",
      "--json",
    ]),
  );
  assert.equal(plan.live, false);
  assert.equal(plan.notional, "20");
  console.log("PASS isolated CLI");
  const consumer = `
    import {aroon, scan, venues, order, cancel} from "multi-exchange-aroon-cli";
    if (venues.length !== 10 || typeof scan !== "function" || typeof cancel !== "function") throw Error();
    const result = aroon([{openTime:0,high:2,low:1},{openTime:1,high:3,low:2}],1,1,2);
    if (result.up !== 100 || result.down !== 0) throw Error();
    const plan = await order({venue:"okx",asset:"ETH",side:"sell",size:"0.01",price:"1000"});
    if (plan.live || plan.notional !== "10") throw Error();
  `;
  run(process.execPath, ["--input-type=module", "-e", consumer]);
  console.log("PASS ESM consumer");
  writeFileSync(
    join(temp, "consumer.mts"),
    consumer +
      `
    import type {ScanOptions,ScanResult,Venue} from "multi-exchange-aroon-cli";
    const venue:Venue = "htx";
    const options:ScanOptions = {venues:[venue], interval:"5m"};
    const read = ():Promise<ScanResult[]> => scan(options);
    // @ts-expect-error invalid markets must be rejected
    const invalid:Venue = "unsupported";
  `,
  );
  run(process.execPath, [
    resolve("node_modules/typescript/bin/tsc"),
    "--strict",
    "--module",
    "NodeNext",
    "--target",
    "ES2023",
    "--noEmit",
    "consumer.mts",
  ]);
  console.log("PASS strict TypeScript consumer");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
