import { describe, expect, it, vi } from "vitest";
import { createDataGridStore } from "../store/create-store";
import type { InternalSyncProps } from "../store/types";
import { rejectText } from "../cell-types/safe-from-text";
import { pasteText } from "./use-grid-clipboard";

type Row = { id: string; qty: number | null; score: number | null };

describe("the message of a pasted cell that fromText refuses", () => {
  it("is labels.grid.editorTextRejected, and the message of rejectText(message) where a type sets one", async () => {
    const onValidationError = vi.fn();
    const score = { ...(await import("../cell-types/number")).numberCellType, fromText: () => rejectText("Enter 0 to 5") };
    const store = createDataGridStore({
      data: [{ id: "r", qty: 1, score: 1 }],
      columns: [
        { id: "qty", header: "Qty", accessorKey: "qty", type: "number" },
        { id: "score", header: "Score", accessorKey: "score", type: "score" },
      ],
      cellTypes: { score },
      getRowId: (row: Row) => row.id,
      labels: { grid: { editorTextRejected: "Wert nicht lesbar" } },
      onValidationError,
    } as unknown as InternalSyncProps);
    store.getState().actions.selectCellAt({ col: 0, row: 0 });
    pasteText(store.getState(), store.getState().actions, "abc\t9", undefined, store);
    await vi.waitFor(() => expect(onValidationError).toHaveBeenCalled());
    const messages = (onValidationError.mock.calls[0]![0] as { rejected: { message: string }[] }).rejected.map((cell) => cell.message);
    expect(messages).toEqual(["Wert nicht lesbar", "Enter 0 to 5"]);
  });
});
