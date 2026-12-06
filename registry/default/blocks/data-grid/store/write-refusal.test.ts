import { describe, expect, it } from "vitest";
import type { ColumnDef, DataChange } from "../types";
import { columnRefusal, gestureRefusal, sourceRefusal } from "./write-refusal";

type Source = DataChange<unknown>["source"];
type Grid = { readOnly: boolean; serverHeld: boolean };

const open: Grid = { readOnly: false, serverHeld: false };
const readOnly: Grid = { readOnly: true, serverHeld: false };
const held: Grid = { readOnly: false, serverHeld: true };
const both: Grid = { readOnly: true, serverHeld: true };

describe("gestureRefusal", () => {
  it.each([
    ["open", open, null],
    ["read-only", readOnly, "readOnly"],
    ["server-held", held, "server-held"],
    ["read-only and held names read-only", both, "readOnly"],
  ] as const)("%s grid", (_name, grid, expected) => {
    expect(gestureRefusal(grid)).toBe(expected);
  });
});

describe("sourceRefusal", () => {
  const gestures: Source[] = ["paste", "fill", "cut", "delete", "replace", "row-operation", "history", "import"];
  const consumer: Source[] = ["edit", "app", "merge", "id-swap"];
  const rows: [string, Grid, Source[], "readOnly" | "server-held" | null][] = [
    ["open grid takes every source", open, [...gestures, ...consumer, "stream", "rollback"], null],
    ["read-only grid refuses gestures and consumer writes", readOnly, [...gestures, ...consumer], "readOnly"],
    ["read-only grid takes a push and a rollback", readOnly, ["stream", "rollback"], null],
    ["held grid refuses gesture sources", held, gestures, "server-held"],
    ["held grid takes consumer writes and pushes", held, [...consumer, "stream", "rollback"], null],
    ["read-only and held names read-only for a gesture", both, gestures, "readOnly"],
    ["read-only and held lets a push through", both, ["stream", "rollback"], null],
  ];
  it.each(rows)("%s", (_name, grid, sources, expected) => {
    for (const source of sources) expect(sourceRefusal(grid, source), source).toBe(expected);
  });
});

describe("columnRefusal", () => {
  const editable: ColumnDef<{ a: number }, unknown> = { id: "a", header: "A", accessorKey: "a" };
  const locked: ColumnDef<{ a: number }, unknown> = { ...editable, readOnly: true };
  const lockedForRow: ColumnDef<{ a: number }, unknown> = { ...editable, readOnly: (row) => row.a > 1 };
  const computed: ColumnDef<{ a: number }, unknown> = { id: "c", header: "C", accessorFn: (row) => row.a };
  it.each([
    ["editable column", editable, "edit", null],
    ["read-only column", locked, "edit", "readOnly"],
    ["read-only column takes a push", locked, "stream", null],
    ["per-row read-only, locked row", lockedForRow, "paste", "readOnly"],
    ["no write path", computed, "edit", "readOnly"],
    ["no write path refuses a push", computed, "stream", "readOnly"],
  ] as const)("%s", (_name, column, source, expected) => {
    expect(columnRefusal({}, column, { a: 2 }, source)).toBe(expected);
  });
});
