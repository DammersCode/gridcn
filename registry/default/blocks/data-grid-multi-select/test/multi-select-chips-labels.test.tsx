import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DataGridProvider } from "@/registry/default/blocks/data-grid/data-grid";
import { MultiSelectChips } from "../multi-select-chips";
import { chipTextsOf, type MultiSelectOptions } from "../multi-select-model";

afterEach(cleanup);

const choices = ["a", "b", "c"].map((value) => ({ value, label: value.toUpperCase() }));
const options = (labels?: MultiSelectOptions["labels"]): MultiSelectOptions => ({ choices, maxChips: 1, labels });

function mount(column: MultiSelectOptions) {
  const grid = { multiSelect: { moreCount: (count: number) => `plus ${count}` } };
  return render(
    <DataGridProvider defaultData={[{ id: "1" }]} columns={[{ id: "id", header: "Id", accessorKey: "id" }]} labels={grid}>
      <MultiSelectChips value={["a", "b", "c"]} options={column} />
    </DataGridProvider>,
  );
}

describe("MultiSelectChips more-count label", () => {
  it("reads labels.multiSelect.moreCount of the grid", () => {
    expect(mount(options()).container.textContent).toContain("plus 2");
  });

  it("lets the column options.labels win over the grid", () => {
    expect(mount(options({ moreCount: (count) => `col ${count}` })).container.textContent).toContain("col 2");
  });

  it("writes the default count in the grid locale, as the editor does", () => {
    const { container } = render(
      <DataGridProvider defaultData={[{ id: "1" }]} columns={[{ id: "id", header: "Id", accessorKey: "id" }]} locale="ar-EG">
        <MultiSelectChips value={["a", "b", "c"]} options={options()} />
      </DataGridProvider>,
    );
    expect(container.textContent).toContain("+٢");
  });

  it("reserves the width of a given moreCount", () => {
    expect(chipTextsOf(["a", "b", "c"], options(), (count) => `plus ${count}`).more).toBe("plus 2");
  });
});
