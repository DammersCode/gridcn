import { Gauge } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export function BenchmarkButton() {
  return (
    <Button render={<Link href="/benchmark" />} nativeButton={false} variant="outline" className="not-prose my-4">
      <Gauge />
      Benchmark
    </Button>
  );
}
