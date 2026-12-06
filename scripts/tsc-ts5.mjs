import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const VERSION = "5.9.3";
const prefix = join(tmpdir(), `gridcn-typescript-${VERSION}`);
const tsc = join(prefix, "node_modules", "typescript", "bin", "tsc");

// A local node_modules/.bin/tsc shadows `npx -p typescript@5`, so the 5.x gate ran 7.x; install into a private prefix and run its bin directly.
if (!existsSync(tsc)) {
  mkdirSync(prefix, { recursive: true });
  const install = spawnSync("npm", ["install", "--prefix", prefix, "--no-save", "--no-audit", "--no-fund", `typescript@${VERSION}`], { stdio: "inherit", shell: true });
  if (install.status !== 0) process.exit(install.status ?? 1);
}
process.exit(spawnSync(process.execPath, [tsc, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);
