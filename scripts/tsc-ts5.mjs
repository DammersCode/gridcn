import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

// A local node_modules/.bin/tsc shadows `npx -p typescript@5`, so the 5.x gate ran 7.x; run the pinned typescript5 alias directly.
const tsc = createRequire(import.meta.url).resolve("typescript5/bin/tsc");
process.exit(spawnSync(process.execPath, [tsc, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);
