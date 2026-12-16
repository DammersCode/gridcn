import { expect, it } from "vitest";
import * as dataGrid from "@/registry/default/blocks/data-grid/data-grid";
import * as dataGridSdk from "@/registry/default/blocks/data-grid/data-grid-sdk";
import * as dataGridShared from "@/registry/default/blocks/data-grid/data-grid-shared";
import * as dataGridKeybindings from "@/registry/default/blocks/data-grid-keybindings/data-grid-keybindings";
import * as serverQuerySdk from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query-sdk";

// Docs teach only `formatShortcut`/`isMacPlatform`; the instance id is an add-on seam on the sdk surface.
it("keeps the add-on seams off the `data-grid` consumer barrel", () => {
  expect(dataGrid).toHaveProperty("isMacPlatform");
  expect(dataGrid).toHaveProperty("formatShortcut");
  expect(dataGrid).not.toHaveProperty("formatShortcutToken");
  expect(dataGrid).not.toHaveProperty("useDataGridInstanceId");
});

it("carries the instance id on the `data-grid-sdk` surface and no unused token formatter", () => {
  expect(dataGridSdk).toHaveProperty("useDataGridInstanceId");
  expect(dataGridSdk).not.toHaveProperty("formatShortcutToken");
  expect(dataGridSdk).not.toHaveProperty("useDataGridStore");
});

// Add-on-only runtime names live on the sdk surface; the docs teach none of them to consumers.
it("moves the add-on-only store, attribute, history, and operator names to `data-grid-sdk`", () => {
  const moved = [
    "useDataGridStoreApi",
    "useDataGridCommands",
    "GRID_ATTR",
    "gridAttrSelector",
    "createHistory",
    "setCellValue",
    "useDataGridColumnFeatureFlags",
    "useDataGridSearchMatches",
    "useDataGridColumnGroupModel",
    "useDataGridSearchCapped",
    "useDataGridIsColumnFiltered",
    "TEXT_FILTER_OPERATORS",
    "COMPARISON_FILTER_OPERATORS",
    "SET_FILTER_OPERATORS",
    "rowAccessorFor",
    "makeFilterPredicate",
    "toSafeText",
  ];
  for (const name of moved) {
    expect(dataGrid, name).not.toHaveProperty(name);
    expect(dataGridSdk, name).toHaveProperty(name);
  }
  expect(dataGrid).toHaveProperty("useDataGridStoreProps");
});

// The core `formatShortcut` returns the same tokens; the keybindings entry point stops re-exporting the name.
it("keeps `bindingTokens` off the `data-grid-keybindings` entry point", () => {
  expect(dataGridKeybindings).toHaveProperty("BindingChips");
  expect(dataGridKeybindings).not.toHaveProperty("bindingTokens");
});

it("keeps the removed core hooks and helpers off the `data-grid` barrel", () => {
  const removed = [
    "useDataGridRowCount",
    "useDataGridHasActiveCell",
    "useDataGridIsSearchMatch",
    "useDataGridIsRowSelected",
    "useDataGridIsRowChannelSelected",
    "useDataGridIsRowCellSelected",
    "useDataGridAllRowsSelected",
    "useDataGridHeaderClickBehavior",
    "useDataGridRowMarkers",
    "useDataGridSelectionConfig",
    "deepMergeLabels",
    "measureTextWidths",
  ];
  for (const name of removed) expect(dataGrid, name).not.toHaveProperty(name);
  expect(dataGridSdk).toHaveProperty("useDataGridSelectionConfig");
});

it("lists the runtime names of the `data-grid` barrel so an addition is a visible diff", () => {
  expect(Object.keys(dataGrid).sort()).toMatchSnapshot();
});

it("lists the runtime names of the `data-grid-sdk` module, a public add-on surface, so an addition is a visible diff", () => {
  expect(Object.keys(dataGridSdk).sort()).toMatchSnapshot();
});

// Removing a name from the server-safe entry is Breaking, so the list is pinned exactly.
it("exports from `data-grid-shared` the same functions as the `data-grid` barrel", () => {
  expect(Object.keys(dataGridShared).sort()).toEqual(["defineColumns", "isFilterGroup"]);
  // oxlint-disable-next-line import/namespace -- the test walks every export by name
  for (const [name, value] of Object.entries(dataGridShared)) expect(dataGrid[name as keyof typeof dataGrid], name).toBe(value);
});

it("lists the runtime names of the `data-grid-server-query-sdk` module so an addition is a visible diff", () => {
  expect(Object.keys(serverQuerySdk).sort()).toMatchSnapshot();
});
