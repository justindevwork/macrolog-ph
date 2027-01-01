/**
 * MacroLog PH — Test runner wrapping Node's built-in `node --test`
 * and emitting a machine-readable invariant line:
 * STATUS: PASS | Failed: 0 | Total: N
 */

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const testsDir = path.join(rootDir, "tests");

const testFiles = readdirSync(testsDir)
  .filter((name) => name.endsWith(".test.js"))
  .sort()
  .map((name) => path.join("tests", name));

if (testFiles.length === 0) {
  console.error("No test files found under tests/*.test.js");
  console.log("STATUS: FAIL | Failed: 0 | Total: 0");
  process.exit(1);
}

const result = spawnSync(
  process.execPath,
  ["--test", "--test-reporter=tap", ...testFiles],
  {
    cwd: rootDir,
    encoding: "utf8",
  },
);

if (result.stdout) {
  process.stdout.write(result.stdout);
}
if (result.stderr) {
  process.stderr.write(result.stderr);
}

const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;

function parseTapMetric(label) {
  const regex = new RegExp(`^#\\s+${label}\\s+(\\d+)\\s*$`, "gm");
  let lastMatch = null;
  let match;
  while ((match = regex.exec(output)) !== null) {
    lastMatch = Number(match[1]);
  }
  return lastMatch;
}

const total = parseTapMetric("tests");
const failed = parseTapMetric("fail");
const cancelled = parseTapMetric("cancelled") ?? 0;

if (total === null || failed === null) {
  console.error("Failed to parse TAP test summary counts.");
  console.log("STATUS: FAIL | Failed: 1 | Total: 0");
  process.exit(1);
}

const effectiveFailed = failed + cancelled;
const passed = result.status === 0 && effectiveFailed === 0 && total > 0;

if (passed) {
  console.log(`STATUS: PASS | Failed: 0 | Total: ${total}`);
  process.exit(0);
} else {
  console.log(`STATUS: FAIL | Failed: ${effectiveFailed} | Total: ${total}`);
  process.exit(result.status && result.status !== 0 ? result.status : 1);
}
