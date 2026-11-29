// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** True outside production builds. Needs a bundler that replaces `process.env.NODE_ENV`, as React does. */
export function isDev(): boolean {
  return process.env.NODE_ENV !== "production";
}

export function warnDev(message: string): void {
  // the literal, not isDev(): minifiers fold it but do not inline a function call
  if (process.env.NODE_ENV !== "production") console.warn(`[data-grid] ${message}`);
}

/** A dev warning that fires once per key for the lifetime of the returned function. */
export function createWarnOnce(): (key: string, message: string | (() => string)) => void {
  const warned = new Set<string>();
  return (key, message) => {
    if (warned.has(key)) return;
    warned.add(key);
    warnDev(typeof message === "function" ? message() : message);
  };
}
