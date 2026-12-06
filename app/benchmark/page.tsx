import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import { BenchmarkApp } from "./_components/benchmark-app";

export const metadata: Metadata = {
  title: "Benchmark",
  description: "Run the gridcn benchmark in your browser: scroll, sort, filter, edit, and expand 10,000 to 1,000,000 rows and read the frame times.",
};

export default function BenchmarkPage() {
  return (
    <>
      <BenchmarkApp />
      {/* A sibling, so a progress update renders the toast and nothing of the page. */}
      <Toaster position="bottom-right" />
    </>
  );
}
