import * as codeMod from "../scripts/verify-docs-code.mjs";

export type Run = { failures: string[]; warnings: string[]; checked?: number; fragments?: number; pending?: number };
type Opts = Record<string, unknown>;

const run = codeMod.run as (o: Opts) => Run;
export const tscCompilers = codeMod.tscCompilers as (root: string) => string[];

// TypeScript 5.9 costs 3x the native compiler; only the tests that name both compilers pay for it.
export const runCode = (o: Opts): Run => run({ compilers: tscCompilers(process.cwd()).slice(0, 1), ...o });
export const runCodeBothCompilers = (o: Opts): Run => run(o);
