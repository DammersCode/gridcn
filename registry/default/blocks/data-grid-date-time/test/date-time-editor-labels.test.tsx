import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider } from "@/registry/default/blocks/data-grid/data-grid";
import { DateTimeEditor } from "../date-time-editor";
import type { DateTimeOptions } from "../date-time-model";

afterEach(cleanup);

function placeholder(options?: DateTimeOptions): string | null {
  const props = { value: null, options, onChange: vi.fn(), commit: vi.fn(), cancel: vi.fn(), column: { id: "at", header: "At" } } as never;
  render(
    <DataGridProvider defaultData={[{ id: "1" }]} columns={[{ id: "id", header: "Id", accessorKey: "id" }]} labels={{ dateTime: { placeholder: "tt.mm.jjjj" } }}>
      <DateTimeEditor {...(props as object as Parameters<typeof DateTimeEditor>[0])} />
    </DataGridProvider>,
  );
  return document.querySelector("input")?.getAttribute("placeholder") ?? null;
}

describe("DateTimeEditor labels", () => {
  it("reads labels.dateTime of the grid", () => {
    expect(placeholder()).toBe("tt.mm.jjjj");
  });

  it("lets the column options.labels win", () => {
    expect(placeholder({ labels: { placeholder: "col" } })).toBe("col");
  });
});
