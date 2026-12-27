#!/usr/bin/env node
import { run } from "./command.js";

const args = process.argv.slice(2);
try {
  const { code, output } = await run(args);
  console.log(output);
  process.exitCode = code;
} catch (error) {
  const message = error instanceof Error ? error.message : "Command failed";
  console.error(args.includes("--json") ? JSON.stringify({ error: message }) : message);
  process.exitCode = 2;
}
