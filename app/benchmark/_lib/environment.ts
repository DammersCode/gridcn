/**
 * Run environment stamped onto every result set. v1's numbers were taken under `next dev`, where
 * Turbopack's dev bundle + React's development build inflate per-commit cost for the grid that
 * commits most (gridcn) far more than for grids that coalesce into fewer, larger React renders —
 * so a dev-mode result is not comparable to a production one and must never be read as one.
 */

export type BenchmarkEnvironment = {
  mode: "development" | "production";
  isDev: boolean;
  /** Short commit sha, when the build exposes it (Vercel does; a local `next build` usually doesn't). */
  commit: string | null;
  userAgent: string;
  /** Browser name and major version read from the user agent, such as `Chrome 142`. */
  browser: string;
  devicePixelRatio: number | null;
  /** Display refresh rate measured from requestAnimationFrame; `null` until measured. */
  refreshHz: number | null;
  /** Chrome-only; absent means heap columns read n/a. */
  hasHeapApi: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
};

/** The first known browser token of a user agent with its major version. */
export function browserName(userAgent: string): string {
  for (const [token, name] of [["Edg/", "Edge"], ["OPR/", "Opera"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Version/", "Safari"]] as const) {
    const at = userAgent.indexOf(token);
    if (at >= 0) return `${name} ${Number.parseInt(userAgent.slice(at + token.length), 10)}`;
  }
  return "unknown browser";
}

/** The median frame gap over `frames` animation frames, as a rounded refresh rate. */
export function measureRefreshHz(frames = 30): Promise<number> {
  return new Promise((resolve) => {
    const gaps: number[] = [];
    let last = 0;
    function step(now: number) {
      if (last > 0) gaps.push(now - last);
      last = now;
      if (gaps.length < frames) {
        requestAnimationFrame(step);
        return;
      }
      const sorted = gaps.toSorted((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      resolve(median > 0 ? Math.round(1000 / median) : 0);
    }
    requestAnimationFrame(step);
  });
}

export function readEnvironment(): BenchmarkEnvironment {
  const isDev = process.env.NODE_ENV !== "production";
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  // Non-standard but widely shipped in Chrome; typed locally rather than polluting the global lib.
  const extended = nav as (Navigator & { deviceMemory?: number }) | undefined;
  return {
    mode: isDev ? "development" : "production",
    isDev,
    commit: process.env["NEXT_PUBLIC_COMMIT_SHA"]?.slice(0, 7) ?? null,
    userAgent: nav?.userAgent ?? "unknown",
    browser: browserName(nav?.userAgent ?? ""),
    devicePixelRatio: typeof window === "undefined" ? null : window.devicePixelRatio,
    refreshHz: null,
    hasHeapApi: typeof performance !== "undefined" && "memory" in performance,
    deviceMemoryGb: extended?.deviceMemory ?? null,
    hardwareConcurrency: nav?.hardwareConcurrency ?? null,
  };
}

export const DEV_MODE_WARNING =
  "Running under `next dev` — these numbers are NOT comparable with a production build. Turbopack + React's development build tax every React commit, which penalizes commit-heavy architectures disproportionately. Run `pnpm build && pnpm start` and benchmark the production server before trusting any figure here.";
