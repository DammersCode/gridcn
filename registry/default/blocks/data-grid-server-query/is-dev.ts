// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** True outside production builds. Needs a bundler that replaces `process.env.NODE_ENV`, as React does. */
export function isDev(): boolean {
  return process.env.NODE_ENV !== "production";
}
