import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const sources = ["app", "components"].flatMap((dir) =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => join(dir, file).replaceAll("\\", "/")),
);
const read = (file: string) => readFileSync(join(root, file), "utf8");

describe("next/dynamic code splitting", () => {
  it("calls next/dynamic only from Client Components, because a Server Component puts every target into the route's first-load JS", () => {
    const users = sources.filter((file) => read(file).includes('from "next/dynamic"'));
    expect(users).toContain("components/registry-examples.tsx");
    expect(users.filter((file) => !/^\s*["']use client["']/.test(read(file)))).toEqual([]);
  });
});
