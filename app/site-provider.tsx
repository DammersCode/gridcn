import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { ReactNode } from "react";

/** The docs theme, search, and analytics of the site pages; the benchmark page runs without them. */
export function SiteProvider({ children }: { children: ReactNode }) {
  return (
    <RootProvider search={{ preload: false }}>
      {children}
      <SpeedInsights />
      <Analytics />
    </RootProvider>
  );
}
