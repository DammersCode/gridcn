import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataGridProvider } from "../store";
import { dateCellType } from "./date";

// The calendar chunk never loads, as with a lost connection.
vi.mock("./date-calendar", () => {
  throw new Error("chunk offline");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

function openEditor() {
  return render(
    <DataGridProvider data={[{ id: "1", when: null }]} columns={[{ id: "when", header: "When", accessorKey: "when", type: "date" }]} getRowId={(r) => r.id}>
      <dateCellType.Editor value={null} row={{}} rowId="1" columnId="when" column={{ id: "when", header: "When" }} onChange={() => {}} commit={() => {}} commitValue={() => {}} cancel={() => {}} />
    </DataGridProvider>,
  );
}

describe("date editor when the calendar fails to load", () => {
  it("keeps the input, drops the busy placeholder, and loads again on the next open", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const first = openEditor();
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    await settle();
    expect(document.querySelector("[data-grid-cell-editor] input")).not.toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    first.unmount();

    openEditor();
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    await settle();
    expect(document.querySelector("[data-grid-cell-editor] input")).not.toBeNull();
  });
});
