import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { DataGridProvider, useDataGridActions } from "@/registry/default/blocks/data-grid/data-grid";
import { useImportBlock } from "./import-dialog";

const wrapper = (readOnly: boolean) =>
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <DataGridProvider data={[]} columns={[]} readOnly={readOnly}>
        {children}
      </DataGridProvider>
    );
  };

describe("useImportBlock", () => {
  it("blocks import on a readOnly grid, also with onImport", () => {
    const onImport = async () => {};
    expect(renderHook(() => useImportBlock(onImport), { wrapper: wrapper(true) }).result.current).toBe("importReadOnly");
    expect(renderHook(() => useImportBlock(undefined), { wrapper: wrapper(true) }).result.current).toBe("importReadOnly");
    expect(renderHook(() => useImportBlock(onImport), { wrapper: wrapper(false) }).result.current).toBeNull();
  });

  it("does not re-render on a data write that leaves the block unchanged", () => {
    const rows = [{ id: "a", n: 1 }];
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders++;
        return { block: useImportBlock(undefined), actions: useDataGridActions() };
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <DataGridProvider data={rows} columns={[{ id: "n", header: "N", accessorKey: "n", type: "number" }]} getRowId={(row) => row.id}>
            {children}
          </DataGridProvider>
        ),
      },
    );
    const before = renders;
    act(() => void result.current.actions.updateCells([{ rowId: "a", columnId: "n", value: 2 }], { source: "stream" }));
    expect(result.current.block).toBeNull();
    expect(renders).toBe(before);
  });
});
