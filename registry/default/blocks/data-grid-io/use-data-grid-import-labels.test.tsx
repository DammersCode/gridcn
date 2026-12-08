import type { ReactNode } from "react";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DataGridProvider, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridImportPreview } from "./use-data-grid-import";
import { parseImportFile } from "./parse-import-file";

vi.mock("./parse-import-file", async (importOriginal) => ({ ...(await importOriginal<typeof import("./parse-import-file")>()), parseImportFile: vi.fn() }));

type Row = { id: string; day: string | null };
const columns = defineColumns<Row>()([{ id: "day", header: "Day", accessorKey: "day", type: "date" }] as const);

describe("useDataGridImportPreview build() labels", () => {
  it("reports the unreadable text with the labels of the current render", async () => {
    vi.mocked(parseImportFile).mockResolvedValue({ rows: [["Day"], ["not a date"]], delimiter: "," });
    let editorTextRejected = "first";
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(row) => row.id} labels={{ grid: { editorTextRejected } }}>
        {children}
      </DataGridProvider>
    );
    const { result, rerender } = renderHook(() => useDataGridImportPreview({ columnFallback: (index) => `Column ${index}` }), { wrapper });
    await act(async () => {
      await result.current.loadFile(new File(["unused"], "a.csv", { type: "text/csv" }), [{ id: "day", header: "Day" }]);
    });
    editorTextRejected = "second";
    rerender();
    const built = await result.current.build({ createRow: (index) => ({ id: String(index), day: null }) });
    expect(built?.rejected[0]?.message).toBe("second");
  });

  it("reports a failed checkImport with the checkFailed of the hook's own labels", async () => {
    vi.mocked(parseImportFile).mockResolvedValue({ rows: [["Day"], ["2026-01-02"]], delimiter: "," });
    const onError = vi.fn();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DataGridProvider data={[] as Row[]} columns={columns} getRowId={(row) => row.id}>
        {children}
      </DataGridProvider>
    );
    const { result } = renderHook(() => useDataGridImportPreview({ labels: { checkFailed: "Prüfung fehlgeschlagen" }, onError }), { wrapper });
    await act(async () => {
      await result.current.loadFile(new File(["unused"], "a.csv", { type: "text/csv" }), [{ id: "day", header: "Day" }]);
    });
    const checkImport = () => Promise.reject(new Error("down"));
    await result.current.build({ createRow: (index) => ({ id: String(index), day: null }), checkImport });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "import-failed", message: "Prüfung fehlgeschlagen" }));
  });
});
