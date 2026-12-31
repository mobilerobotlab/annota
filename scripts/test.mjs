// Runs every test/*.test.js with the built-in test runner.
// Node 20 does not expand glob patterns in `node --test`, so the files are listed here.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = fs
  .readdirSync(path.join(root, "test"))
  .filter((f) => f.endsWith(".test.js"))
  .sort()
  .map((f) => path.join("test", f));

const result = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], {
  cwd: root,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
