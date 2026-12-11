import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDataGridImportPreview } from "./use-data-grid-import";
import type { CsvDelimiter } from "./parse-import-file";

describe("useDataGridImportPreview defaults", () => {
  it("parses the next file with a defaultDelimiter that changed while the hook stayed mounted", async () => {
    const initialProps: { defaultDelimiter: CsvDelimiter } = { defaultDelimiter: "," };
    const { result, rerender } = renderHook(({ defaultDelimiter }) => useDataGridImportPreview({ defaults: { defaultDelimiter } }), { initialProps });
    rerender({ defaultDelimiter: ";" });
    await act(async () => result.current.loadFile(new File(["Name;Role\nAda;Admin"], "people.csv", { type: "text/csv" }), [{ id: "name", header: "Name" }]));
    expect(result.current.preview?.importHeaders).toEqual(["Name", "Role"]);
  });
});
