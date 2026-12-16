import { ThemeProvider } from "next-themes";
import type { ReactNode } from "react";

/** The theme only, with the docs theme options, so the page reads the same stored theme without the docs providers. */
export default function BenchmarkLayout({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      {children}
    </ThemeProvider>
  );
}
