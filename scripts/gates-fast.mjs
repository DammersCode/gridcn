// Local pre-check, not the commit gate: runs types, lint and the unit project (no coverage) side by side.
// Usage: node scripts/gates-fast.mjs
import { execSync, spawn } from "node:child_process";
import { mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The type-aware lint reads the generated .source and .next types, so they exist before the jobs start.
execSync("pnpm types:gen", { stdio: "ignore" });

const jobs = [
  ["types", "npx tsc --noEmit"],
  ["lint", "pnpm lint"],
  ["unit", "npx vitest run --project unit --project unit-perf"],
];
const dir = mkdtempSync(join(tmpdir(), "gates-fast-"));

const results = await Promise.all(
  jobs.map(
    ([name, cmd]) =>
      new Promise((resolve) => {
        const log = join(dir, `${name}.log`);
        const out = openSync(log, "w");
        const child = spawn(cmd, { shell: true, stdio: ["ignore", out, out] });
        const start = Date.now();
        child.on("close", (code) => resolve({ name, code, log, seconds: Math.round((Date.now() - start) / 1000) }));
      }),
  ),
);

for (const { name, code, log, seconds } of results) {
  console.log(`${name}: ${code === 0 ? "ok" : `exit ${code}`} (${seconds}s)`);
  if (code !== 0) console.log(readFileSync(log, "utf8").split("\n").slice(-25).join("\n"));
}
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
