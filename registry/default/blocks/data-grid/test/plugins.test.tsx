import { StrictMode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { StoreApi } from "zustand/vanilla";
import {
  DataGrid,
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  useDataGridApi,
  type ColumnDef,
  type DataChange,
  type DataGridApi,
  type DataGridPlugin,
  type RowBandRenderCtx,
} from "../data-grid";
import { useDataGridStoreApi, type DataGridStoreState } from "../store";
import { EMPTY_PLUGINS, pluginCellMenuItems, mergePluginCommands, mergePluginKeymaps, resolvePluginsList } from "../store/plugins";
import { DEFAULT_KEYMAP } from "../keyboard";
import { dispatchGridAction } from "../interaction/use-grid-interaction";
import { useDataGridHistory } from "@/registry/default/blocks/data-grid-history/data-grid-history";
import { useDataGridFill } from "@/registry/default/blocks/data-grid-fill/data-grid-fill";
import { useDataGridPinnedRows } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";

type Row = { id: string; name: string; qty: number };

// Stable module-level references: a fresh `data`/`columns`/`getRowId` identity per render re-syncs
// the recompute slice (a store set, and a dev-warn), which would defeat the identity tests below.
const columns: readonly ColumnDef<Row, unknown>[] = [
  { id: "name", header: "Name", accessorKey: "name", width: 120 },
  { id: "qty", header: "Qty", accessorKey: "qty", type: "number", width: 80 },
];
const rows: readonly Row[] = Array.from({ length: 4 }, (_, i) => ({ id: String(i), name: `Row ${i}`, qty: i }));
const getRowId = (row: Row) => row.id;

/** The store's data as `Row[]` (the store types it `unknown[]`). */
const data = () => store!.getState().data as readonly Row[];

function editChange(rowId: string, next: Row, prev: Row): DataChange<Row> {
  return {
    source: "edit",
    ops: [{ type: "update", rowId, row: next, prev, cells: [{ columnId: "name", value: next.name, prev: prev.name }] }],
  };
}

let store: StoreApi<DataGridStoreState> | null = null;
function StoreCapture() {
  store = useDataGridStoreApi();
  return null;
}

function mountGrid(
  plugins: readonly DataGridPlugin[],
  extra: { data?: readonly Row[]; defaultData?: readonly Row[]; onDataChange?: (next: readonly Row[], change: DataChange<Row>) => void; readOnly?: boolean; columns?: readonly ColumnDef<Row, unknown>[] } = {},
) {
  store = null;
  render(
    <DataGridProvider
      data={extra.data}
      defaultData={extra.defaultData}
      columns={extra.columns ?? columns}
      getRowId={getRowId}
      plugins={plugins}
      onDataChange={extra.onDataChange}
      readOnly={extra.readOnly}
    >
      <DataGridRoot aria-label="Test" className="h-[360px]">
        <DataGridHeader />
        <DataGridBody />
        <StoreCapture />
      </DataGridRoot>
    </DataGridProvider>,
  );
  return { actions: () => store!.getState().actions, store: () => store! };
}

afterEach(cleanup);

// jsdom performs no layout; drive useRowWindow's viewport math by stubbing clientHeight.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      return 360; // 10 rows visible at rowHeight 36
    },
  });
});

describe("plugin conflicts (decision 3 table)", () => {
  it("two plugins with the same name: the later plugin is ignored, dev-warns once", () => {
    const warn = vi.fn();
    const first = { name: "x", Overlay: () => null };
    const second = { name: "x", Overlay: () => null };
    const resolved = resolvePluginsList([first, second], {}, warn);
    // the later plugin is ignored in every resolved member
    expect(resolved.overlays).toHaveLength(1);
    expect(resolved.overlays[0]!.name).toBe("x");
    expect(resolved.overlays[0]!.Overlay).toBe(first.Overlay);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe("name:x");
    expect(warn.mock.calls[0]![1]).toContain("two plugins named");
  });

  it("two plugins with the same name: the later plugin's commands and keymap do not merge", () => {
    const warn = vi.fn();
    const first: DataGridPlugin = { name: "x", commands: { undo: { run: () => {} } } };
    const second: DataGridPlugin = {
      name: "x",
      commands: { undo: { run: () => {} }, fillDown: { run: () => {} } },
      keymap: { fillDown: ["mod+shift+d"] },
      Mount: () => null,
      onDataChange: () => {},
      rowBands: { top: [0], render: () => null },
    };
    const resolved = resolvePluginsList([first, second], {}, warn);
    expect(resolved.list).toEqual([first]);
    expect(resolved.mounts).toHaveLength(0);
    expect(resolved.observers).toHaveLength(0);
    expect(resolved.bands.top).toHaveLength(0);
    const commands = mergePluginCommands(resolved.list, null, warn)!;
    expect(commands["undo"]).toBe(first.commands!["undo"]);
    expect(commands["fillDown"]).toBeUndefined();
    expect(mergePluginKeymaps(resolved.list, undefined, warn).fillDown).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a grid with two plugins of the same name runs the first plugin's command only", () => {
    const firstUndo = vi.fn();
    const secondUndo = vi.fn();
    const h = mountGrid([
      { name: "x", commands: { undo: { run: firstUndo } } },
      { name: "x", commands: { undo: { run: secondUndo } }, keymap: { undo: ["mod+shift+k"] } },
    ]);
    const state = h.store().getState();
    expect(state.plugins.list).toHaveLength(1);
    expect(state.keymap.undo).toBeUndefined();
    state.commands!["undo"]!.run({} as never);
    expect(firstUndo).toHaveBeenCalledTimes(1);
    expect(secondUndo).not.toHaveBeenCalled();
  });

  it("a unique plugin list resolves to the prop array itself", () => {
    const list = [{ name: "a" }, { name: "b" }];
    expect(resolvePluginsList(list, {}, vi.fn()).list).toBe(list);
  });

  it("two plugins with the same command name: the first plugin keeps it, dev-warns with both names", () => {
    const warn = vi.fn();
    const p1 = { name: "p1", commands: { save: { run: () => {} } } };
    const p2 = { name: "p2", commands: { save: { run: () => {} } } };
    const merged = mergePluginCommands([p1, p2], null, warn)!;
    expect(merged["save"]).toBe(p1.commands!.save);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe("cmd-conflict:save:p1:p2");
    expect(warn.mock.calls[0]![1]).toContain("p1");
    expect(warn.mock.calls[0]![1]).toContain("p2");
  });

  it("the consumer's commands win over a plugin command, silently", () => {
    const warn = vi.fn();
    const consumerSave = { run: () => {} };
    const merged = mergePluginCommands([{ name: "p", commands: { save: { run: () => {} } } }], { save: consumerSave }, warn)!;
    expect(merged["save"]).toBe(consumerSave);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin command named after a built-in action is dropped with a dev warn; an add-on action name is an ordinary command", () => {
    const warn = vi.fn();
    const plugin = {
      name: "p",
      commands: {
        selectAll: { run: () => {} },
        fillDown: { run: () => {} },
        undo: { run: () => {} },
      },
    };
    const merged = mergePluginCommands([plugin], null, warn)!;
    expect(merged["selectAll"]).toBeUndefined();
    expect(merged["fillDown"]).toBe(plugin.commands!.fillDown);
    expect(merged["undo"]).toBe(plugin.commands!.undo);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe("cmd-builtin:p:selectAll");
    expect(warn.mock.calls[0]![1]).toContain("built-in");
  });

  it("a plugin keymap entry naming a non-pluggable built-in is dropped with a dev warn", () => {
    const warn = vi.fn();
    const plugin = { name: "p", keymap: { selectAll: ["mod+s"] } };
    const merged = mergePluginKeymaps([plugin], undefined, warn);
    expect(merged.selectAll).toEqual(DEFAULT_KEYMAP.selectAll);
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["keymap-unpluggable:p:selectAll"]);
  });

  it("a plugin that takes the focusSearch chord warns in development, unless it is find-replace", () => {
    const warn = vi.fn();
    const palette = { name: "palette", commands: { openPalette: { run: () => {} } }, keymap: { openPalette: ["mod+f"] } };
    const findReplace = { name: "find-replace", commands: { openFind: { run: () => {} } }, keymap: { openFind: ["mod+f"] } };
    expect(mergePluginKeymaps([palette], undefined, warn).focusSearch).toEqual([]);
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["keymap-search:palette:openPalette"]);
    warn.mockClear();
    mergePluginKeymaps([findReplace], undefined, warn);
    mergePluginKeymaps([palette], { focusSearch: [] }, warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin keymap binds the plugin's own command", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { custom: { run: () => {} } }, keymap: { custom: ["alt+k"] } };
    const merged = mergePluginKeymaps([plugin], undefined, warn) as Record<string, string[]>;
    expect(merged["custom"]).toEqual(["alt+k"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin binding a key another action holds is dropped with a dev warn", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { custom: { run: () => {} } }, keymap: { custom: [DEFAULT_KEYMAP.selectAll![0]!, "alt+k"] } };
    const merged = mergePluginKeymaps([plugin], undefined, warn) as Record<string, string[]>;
    expect(merged["custom"]).toEqual(["alt+k"]);
    expect(merged["selectAll"]).toEqual(DEFAULT_KEYMAP.selectAll);
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["keymap-collide:p:custom"]);
  });

  it("the first plugin to bind a key owns it", () => {
    const warn = vi.fn();
    const first = { name: "a", commands: { one: { run: () => {} } }, keymap: { one: ["alt+k"] } };
    const second = { name: "b", commands: { two: { run: () => {} } }, keymap: { two: ["alt+k"] } };
    const merged = mergePluginKeymaps([first, second], undefined, warn) as Record<string, string[]>;
    expect(merged["one"]).toEqual(["alt+k"]);
    expect(merged["two"]).toBeUndefined();
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["keymap-collide:b:two"]);
  });

  it("the consumer keymap overrides a plugin binding for its own command", () => {
    const plugin = { name: "p", commands: { custom: { run: () => {} } }, keymap: { custom: ["alt+k"] } };
    const merged = mergePluginKeymaps([plugin], { custom: ["alt+j"] } as never, vi.fn()) as Record<string, string[]>;
    expect(merged["custom"]).toEqual(["alt+j"]);
  });

  it("a plugin keymap entry naming a command the plugin does not define is dropped with a dev warn", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { undo: { run: () => {} } }, keymap: { redo: ["mod+shift+r"] } };
    const merged = mergePluginKeymaps([plugin], undefined, warn);
    expect(merged.redo).toBeUndefined();
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["keymap-unknown:p:redo"]);
    expect(warn.mock.calls[0]![1]).toContain("defines no such command");
  });

  it("a plugin that names a non-pluggable built-in in commands and keymap keeps the built-in's default bindings", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { selectAll: { run: () => {} } }, keymap: { selectAll: ["mod+shift+k"] } };
    expect(mergePluginCommands([plugin], null, warn)).toBeNull();
    expect(mergePluginKeymaps([plugin], undefined, warn).selectAll).toEqual(DEFAULT_KEYMAP.selectAll);
    expect(warn.mock.calls.map((c) => c[0])).toEqual(["cmd-builtin:p:selectAll", "keymap-unpluggable:p:selectAll"]);
  });

  it("a consumer entry for a plugin action replaces the plugin binding without a collide warning", () => {
    const warn = vi.fn();
    const plugin = {
      name: "p",
      commands: { fillDown: { run: () => {} } },
      keymap: { fillDown: ["mod+c"] },
    };
    const merged = mergePluginKeymaps([plugin], { fillDown: ["mod+c"] }, warn);
    expect(merged.fillDown).toEqual(["mod+c"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin binding a key the consumer gives to another action is dropped; the consumer's binding wins", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { fillDown: { run: () => {} } }, keymap: { fillDown: ["mod+shift+k"] } };
    const merged = mergePluginKeymaps([plugin], { selectAll: ["mod+shift+k"] }, warn);
    expect(merged.fillDown).toBeUndefined();
    expect(merged.selectAll).toEqual(["mod+shift+k"]);
    expect(warn.mock.calls[0]![0]).toBe("keymap-collide:p:fillDown");
  });

  it("a plugin entry is the action's full binding list: a restated default key stays, an added key joins it", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { fillDown: { run: () => {} } }, keymap: { fillDown: ["mod+d", "mod+shift+d"] } };
    expect(mergePluginKeymaps([plugin], undefined, warn).fillDown).toEqual(["mod+d", "mod+shift+d"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin entry keeps one binding for keys that differ only in letter case", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { undo: { run: () => {} } }, keymap: { undo: ["mod+Z", "mod+z", "alt+Backspace"] } };
    expect(mergePluginKeymaps([plugin], undefined, warn).undo).toEqual(["mod+Z", "alt+Backspace"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("an empty plugin entry unbinds the action like an empty consumer entry", () => {
    const plugin = { name: "p", commands: { fillDown: { run: () => {} } }, keymap: { fillDown: [] } };
    expect(mergePluginKeymaps([plugin], undefined, vi.fn()).fillDown).toEqual([]);
  });

  it("a consumer entry replaces the plugin's list", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { fillDown: { run: () => {} } }, keymap: { fillDown: ["mod+d", "mod+shift+d"] } };
    expect(mergePluginKeymaps([plugin], { fillDown: ["mod+c"] }, warn).fillDown).toEqual(["mod+c"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("the find-replace plugin takes mod+f from the default focusSearch binding without a warning", () => {
    const warn = vi.fn();
    const plugin = { name: "find-replace", commands: { openFind: { run: () => {} } }, keymap: { openFind: ["mod+f"] } };
    const merged = mergePluginKeymaps([plugin], undefined, warn);
    expect(merged.openFind).toEqual(["mod+f"]);
    expect(merged.focusSearch).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a plugin binding that repeats another action's key with reordered modifiers and a changed case is dropped", () => {
    const warn = vi.fn();
    const plugin = { name: "p", commands: { fillDown: { run: () => {} } }, keymap: { fillDown: ["shift+mod+K"] } };
    const merged = mergePluginKeymaps([plugin], { selectAll: ["mod+shift+k"] }, warn);
    expect(merged.fillDown).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe("keymap-collide:p:fillDown");
  });

  it("a plugin binding a case variant of the focusSearch key takes it from focusSearch", () => {
    const plugin = { name: "p", commands: { openFind: { run: () => {} } }, keymap: { openFind: ["mod+F"] } };
    const merged = mergePluginKeymaps([plugin], undefined, vi.fn());
    expect(merged.openFind).toEqual(["mod+F"]);
    expect(merged.focusSearch).toEqual([]);
  });

  it("a plugin binding leaves focusSearch alone when the consumer binds it", () => {
    const plugin = { name: "p", commands: { openFind: { run: () => {} } }, keymap: { openFind: ["mod+f"] } };
    const merged = mergePluginKeymaps([plugin], { focusSearch: ["mod+j"] }, vi.fn());
    expect(merged.focusSearch).toEqual(["mod+j"]);
  });

  it("keymap merge order: DEFAULT_KEYMAP <- plugin keymaps (array order) <- consumer keymap", () => {
    const warn = vi.fn();
    const plugin = {
      name: "p",
      commands: { fillDown: { run: () => {} } },
      keymap: { fillDown: ["mod+shift+d"] },
    };
    const merged = mergePluginKeymaps([plugin], { redo: ["mod+r"] }, warn);
    expect(merged.moveUp).toEqual(DEFAULT_KEYMAP.moveUp);
    expect(merged.fillDown).toEqual(["mod+shift+d"]);
    expect(merged.redo).toEqual(["mod+r"]);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("plugin array order precedence", () => {
  const run = () => {};
  it("the first plugin keeps a command name", () => {
    const first = { name: "first", commands: { pick: { run } } };
    const second = { name: "second", commands: { pick: { run: () => {} } } };
    expect(mergePluginCommands([first, second], undefined, vi.fn())!["pick"]).toBe(first.commands.pick);
  });

  it("an earlier plugin keeps a key that a later plugin also binds", () => {
    const first = { name: "first", commands: { one: { run } }, keymap: { one: ["mod+alt+j"] } };
    const second = { name: "second", commands: { two: { run } }, keymap: { two: ["mod+alt+j"] } };
    const merged = mergePluginKeymaps([first, second], undefined, vi.fn());
    expect((merged as Record<string, unknown>)["one"]).toEqual(["mod+alt+j"]);
    expect((merged as Record<string, unknown>)["two"]).toBeUndefined();
  });

  it("a keymap entry of undefined unbinds the action like an empty list", () => {
    const plugin = { name: "p", commands: { fillDown: { run } }, keymap: { fillDown: undefined } };
    expect(mergePluginKeymaps([plugin], undefined, vi.fn()).fillDown).toEqual([]);
  });
});

describe("plugin order (real store)", () => {
  it("overlays, bands, Mounts, and observers follow the array order", () => {
    const overlays = { name: "ov", Overlay: () => null } as const;
    const mounts = { name: "mt", Mount: () => null } as const;
    const bands = {
      name: "bd",
      rowBands: { top: [1], render: () => null },
    } as const;
    const h = mountGrid([overlays, mounts, bands]);
    const resolved = h.store().getState().plugins;
    expect(resolved.overlays.map((o) => o.name)).toEqual(["ov"]);
    expect(resolved.mounts.map((m) => m.name)).toEqual(["mt"]);
    expect(resolved.bands.top.map((b) => b.name)).toEqual(["bd"]);

    const order: string[] = [];
    const obsA = { name: "a", onDataChange: () => order.push("a") } as const;
    const obsB = { name: "b", onDataChange: () => order.push("b") } as const;
    const h2 = mountGrid([obsB, obsA], { data: rows });
    act(() => h2.actions().commitChange(editChange("0", { ...rows[0]!, name: "Changed" }, rows[0]!)));
    expect(order).toEqual(["b", "a"]);
  });
});

describe("plugin identity across renders", () => {
  function Grid({ plugins }: { plugins: readonly DataGridPlugin[] }) {
    return (
      <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={plugins}>
        <DataGridRoot aria-label="Test" className="h-[360px]">
          <DataGridHeader />
          <DataGridBody />
          <StoreCapture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  it("an inline array of stable plugins over 10 re-renders re-resolves nothing (the plugin fields keep their references)", () => {
    const p1 = { name: "a", Overlay: () => null } as const;
    const p2 = { name: "b", Mount: () => null } as const;
    const view = render(<Grid plugins={[p1, p2]} />);
    // the config phase's set runs on every render; the assertion is that the plugin fields never
    // change identity — an entry-equal list must not re-resolve, re-merge, or re-validate
    const stable: boolean[] = [];
    store!.subscribe((state, prev) => {
      stable.push(state.plugins === prev.plugins && state.commands === prev.commands && state.keymap === prev.keymap);
    });
    for (let i = 0; i < 10; i++) view.rerender(<Grid plugins={[p1, p2]} />);
    expect(stable.length).toBe(10);
    expect(stable.every(Boolean)).toBe(true);
  });

  it("an inline plugin literal whose members keep their identity re-resolves nothing", () => {
    const overlay = () => null;
    const mount = () => null;
    function LiteralGrid() {
      // a fresh plugin object per render, but every member keeps its identity
      return <Grid plugins={[{ name: "x", Overlay: overlay, Mount: mount }]} />;
    }
    const view = render(<LiteralGrid />);
    const first = store!.getState();
    const stable: boolean[] = [];
    store!.subscribe((state, prev) => {
      stable.push(state.plugins === prev.plugins && state.commands === prev.commands && state.keymap === prev.keymap);
    });
    for (let i = 0; i < 10; i++) view.rerender(<LiteralGrid />);
    const last = store!.getState();
    // the React Compiler memoizes the stable element and skips the provider re-renders entirely
    // (zero notifications); the invariant is that whatever ran never re-resolved
    expect(stable.every(Boolean)).toBe(true);
    expect(last.plugins).toBe(first.plugins);
    expect(last.commands).toBe(first.commands);
    expect(last.keymap).toBe(first.keymap);
  });

  it("one plugin object passed to two grids dev-warns; the first grid keeps it, the second drops it", () => {
    const plugin = { name: "shared", Mount: () => null } as const;
    const warn = vi.spyOn(console, "warn");
    mountGrid([plugin]);
    const storeA = store!;
    const hB = mountGrid([plugin]);
    const storeB = hB.store();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("already attached");
    expect(storeA.getState().plugins.list).toContain(plugin);
    expect(storeB.getState().plugins.list).toHaveLength(0);
    warn.mockRestore();
  });

  it("a plugin under StrictMode attaches without a warning and keeps its overlay", () => {
    const plugin = { name: "strict", Overlay: () => null } as const;
    const warn = vi.spyOn(console, "warn");
    render(
      <StrictMode>
        <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={[plugin]}>
          <DataGridRoot aria-label="Test" className="h-[360px]">
            <DataGridBody />
            <StoreCapture />
          </DataGridRoot>
        </DataGridProvider>
      </StrictMode>,
    );
    expect(warn).not.toHaveBeenCalled();
    expect(store!.getState().plugins.overlays).toHaveLength(1);
    warn.mockRestore();
  });

  it("unmounting a grid releases its plugin so a remount with the same object keeps it", () => {
    const plugin = { name: "remount", Overlay: () => null } as const;
    const warn = vi.spyOn(console, "warn");
    const first = render(
      <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={[plugin]}>
        <DataGridRoot aria-label="Test" className="h-[360px]"><DataGridBody /></DataGridRoot>
      </DataGridProvider>,
    );
    first.unmount();
    const h = mountGrid([plugin]);
    expect(warn).not.toHaveBeenCalled();
    expect(h.store().getState().plugins.overlays).toHaveLength(1);
    expect(h.store().getState().plugins.list).toHaveLength(1);
    warn.mockRestore();
  });

  it("a keyed re-mount with the same plugin object keeps the plugin", () => {
    const plugin = { name: "keyed", Overlay: () => null } as const;
    const warn = vi.spyOn(console, "warn");
    const grid = (key: string) => (
      <DataGridProvider key={key} data={rows} columns={columns} getRowId={getRowId} plugins={[plugin]}>
        <DataGridRoot aria-label="Test" className="h-[360px]"><DataGridBody /><StoreCapture /></DataGridRoot>
      </DataGridProvider>
    );
    const view = render(grid("1"));
    view.rerender(grid("2"));
    expect(warn).not.toHaveBeenCalled();
    expect(store!.getState().plugins.list).toHaveLength(1);
    expect(store!.getState().plugins.overlays).toHaveLength(1);
    warn.mockRestore();
  });

  it("a plugin moving from one grid to another in one render ends up on the new grid", () => {
    const plugin = { name: "moving", Overlay: () => null } as const;
    const stores: Record<string, StoreApi<DataGridStoreState>> = {};
    function Capture({ id }: { id: string }) {
      stores[id] = useDataGridStoreApi();
      return null;
    }
    const pair = (aPlugins: readonly DataGridPlugin[], bPlugins: readonly DataGridPlugin[]) => (
      <>
        <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={aPlugins}>
          <DataGridRoot aria-label="Test" className="h-[120px]"><DataGridBody /><Capture id="a" /></DataGridRoot>
        </DataGridProvider>
        <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={bPlugins}>
          <DataGridRoot aria-label="Test" className="h-[120px]"><DataGridBody /><Capture id="b" /></DataGridRoot>
        </DataGridProvider>
      </>
    );
    const holdsA = [plugin];
    const none: readonly DataGridPlugin[] = [];
    const holdsB = [plugin];
    const view = render(pair(holdsA, none));
    view.rerender(pair(none, holdsB));
    expect(stores["a"]!.getState().plugins.list).toHaveLength(0);
    expect(stores["b"]!.getState().plugins.list).toHaveLength(1);
  });

  it("a second live grid with the same plugin object stays refused with one warning", () => {
    const plugin = { name: "live-dup", Overlay: () => null } as const;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stores: StoreApi<DataGridStoreState>[] = [];
    function Capture() {
      stores.push(useDataGridStoreApi());
      return null;
    }
    const list = [plugin];
    render(
      <>
        {[0, 1].map((i) => (
          <DataGridProvider key={i} data={rows} columns={columns} getRowId={getRowId} plugins={list}>
            <DataGridRoot aria-label="Test" className="h-[120px]"><DataGridBody />{i === 1 ? <Capture /> : null}</DataGridRoot>
          </DataGridProvider>
        ))}
      </>,
    );
    expect(stores[0]!.getState().plugins.list).toHaveLength(0);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("already attached"))).toHaveLength(1);
    warn.mockRestore();
  });

  it("changing the plugin list between renders releases the removed plugin and claims the added one", () => {
    const first = { name: "first", Overlay: () => null } as const;
    const second = { name: "second", Overlay: () => null } as const;
    const grid = (plugins: readonly DataGridPlugin[]) => (
      <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={plugins}>
        <DataGridRoot aria-label="Test" className="h-[360px]"><DataGridBody /><StoreCapture /></DataGridRoot>
      </DataGridProvider>
    );
    const view = render(grid([first]));
    view.rerender(grid([second]));
    expect(store!.getState().plugins.list.map((p) => p.name)).toEqual(["second"]);
    cleanup();
    mountGrid([first]);
    expect(store!.getState().plugins.list.map((p) => p.name)).toEqual(["first"]);
  });

  it("removing an overlay plugin between renders does not throw", () => {
    const plugin = { name: "ov", Overlay: () => null } as const;
    const h = mountGrid([plugin]);
    expect(h.store().getState().plugins.overlays).toHaveLength(1);
    // re-render the provider with the plugin gone
    render(
      <DataGridProvider data={rows} columns={columns} getRowId={getRowId}>
        <DataGridRoot aria-label="Test" className="h-[360px]">
          <DataGridHeader />
          <DataGridBody />
          <StoreCapture />
        </DataGridRoot>
      </DataGridProvider>,
    );
    expect(store!.getState().plugins).toBe(EMPTY_PLUGINS);
  });
});

describe("row bands from multiple plugins", () => {
  type BandRecord = { rowOffset: number; ariaRowIndexBase: number };

  function bandPlugin(name: "a" | "b", topRows: readonly unknown[], testId: string, records: Record<"a" | "b", BandRecord[]>) {
    return {
      name,
      rowBands: {
        top: topRows,
        render: (ctx: RowBandRenderCtx) => {
          records[name].push({ rowOffset: ctx.rowOffset, ariaRowIndexBase: ctx.ariaRowIndexBase });
          return (
            <div data-testid={testId} style={{ height: `${ctx.rows.length * ctx.rowHeight}px` }}>
              {ctx.rows.map((_, i) => (
                <div key={i} role="row" aria-rowindex={ctx.ariaRowIndexBase + i} />
              ))}
            </div>
          );
        },
      },
    } as const;
  }

  it("two plugins with 1 and 2 top rows give a 3-row band, rowOffset 1 on the second segment, contiguous aria-rowindex", () => {
    const records: Record<"a" | "b", BandRecord[]> = { a: [], b: [] };
    const a = bandPlugin("a", ["band-a-row"], "band-a", records);
    const b = bandPlugin("b", ["band-b-1", "band-b-2"], "band-b", records);
    mountGrid([a, b], { data: rows });

    expect((document.querySelector('[data-testid="band-a"]') as HTMLElement).style.height).toBe("36px");
    expect((document.querySelector('[data-testid="band-b"]') as HTMLElement).style.height).toBe("72px");
    // 1 + 2 = 3 band rows: the header, the bands, and the 4 data rows
    expect(screen.getByRole("grid").getAttribute("aria-rowcount")).toBe("8");
    // the second segment's offset is the rows the first segment takes
    expect(records.a[0]!.rowOffset).toBe(0);
    expect(records.b[0]!.rowOffset).toBe(1);
    const rowIndexes = Array.from(document.querySelectorAll<HTMLElement>('[role="row"]'))
      .map((el) => Number(el.getAttribute("aria-rowindex")))
      .filter((n) => n >= 2)
      .sort((x, y) => x - y);
    expect(rowIndexes).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it("an SSR render with pinned rows has the band heights", () => {
    function SsrGrid() {
      const { plugin } = useDataGridPinnedRows({ topRows: [rows[0]!, rows[1]!] });
      return <DataGrid aria-label="Test" data={rows} columns={columns} getRowId={getRowId} rowHeight={40} plugins={[plugin]} />;
    }
    const html = renderToString(<SsrGrid />);
    expect(html).toContain("data-grid-pinned-row-band");
    expect(html).toContain("height:80px"); // 2 pinned rows x rowHeight 40
  });
});

describe("plugin onDataChange observers", () => {
  it("runs after the store set and after the consumer's onDataChange", () => {
    const order: string[] = [];
    let observedData: readonly Row[] | null = null;
    const plugin = {
      name: "obs",
      onDataChange: (next: readonly Row[]) => {
        order.push("observer");
        observedData = next;
        // the store's set has already landed by the time the observer runs
        expect(next).toBe(store!.getState().data);
      },
    } as const;
    const h = mountGrid([plugin], {
      data: rows,
      onDataChange: (_next) => {
        order.push("consumer");
      },
    });
    const nextRow = { ...rows[0]!, name: "Changed" };
    act(() => h.actions().commitChange(editChange("0", nextRow, rows[0]!)));
    expect(order).toEqual(["consumer", "observer"]);
    expect(observedData!.map((r) => r.id)).toEqual(["0", "1", "2", "3"]);
  });

  it("a throwing observer logs and does not stop the next observer", () => {
    const warn = vi.spyOn(console, "error");
    const ran: string[] = [];
    const h = mountGrid(
      [
        { name: "a", onDataChange: () => { throw new Error("boom"); } } as const,
        { name: "b", onDataChange: () => { ran.push("b"); } } as const,
      ],
      { data: rows, onDataChange: () => {} },
    );
    expect(() => act(() => h.actions().commitChange(editChange("0", { ...rows[0]!, name: "Changed" }, rows[0]!)))).not.toThrow();
    expect(ran).toEqual(["b"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("observer threw");
    expect(data()[0]!.name).toBe("Changed");
    warn.mockRestore();
  });

  it("an observer that calls commitChange keeps its own write", () => {
    let committed = false;
    const h = mountGrid(
      [
        {
          name: "obs",
          onDataChange: (_next: readonly Row[], _change: DataChange<Row>, ctx: { api: DataGridApi<Row> }) => {
            if (!committed) {
              committed = true;
              ctx.api.actions.commitChange({
                source: "app",
                ops: [{ type: "update", rowId: "1", row: { ...rows[1]!, name: "FromObserver" }, prev: rows[1]!, cells: [{ columnId: "name", value: "FromObserver", prev: rows[1]!.name }] }],
              });
            }
          },
        } as const,
      ],
      { data: rows },
    );
    act(() => h.actions().commitChange(editChange("0", { ...rows[0]!, name: "Primary" }, rows[0]!)));
    expect(data()[0]!.name).toBe("Primary");
    expect(data()[1]!.name).toBe("FromObserver");
  });
});

describe("the public surface stays read-only", () => {
  it("api.store.setState and getState().actions._syncProps are undefined at runtime", () => {
    let api: DataGridApi<unknown> | null = null;
    function ApiCapture() {
      api = useDataGridApi();
      return null;
    }
    render(
      <DataGrid aria-label="Test" data={rows} columns={columns} getRowId={getRowId}>
        <ApiCapture />
      </DataGrid>,
    );
    expect((api!.store as unknown as Record<string, unknown>)["setState"]).toBeUndefined();
    expect((api!.store.getState().actions as unknown as Record<string, unknown>)["_syncProps"]).toBeUndefined();
  });

  it("the read state rejects the write surface and the consumer callbacks at the type level", () => {
    let api: DataGridApi<unknown> | null = null;
    function ApiCapture() {
      api = useDataGridApi();
      return null;
    }
    render(
      <DataGrid aria-label="Test" data={rows} columns={columns} getRowId={getRowId}>
        <ApiCapture />
      </DataGrid>,
    );
    // @ts-expect-error — the wrapper is read-only: setState does not exist on it
    const setState = api!.store.setState;
    expect(setState).toBeUndefined();
    const read = api!.store.getState();
    // @ts-expect-error — the consumer's callbacks are not on the read state
    expect(read.onDataChange).toBeUndefined();
  });
});

describe("write guards on a readOnly grid", () => {
  it("commitChange, applyCellUpdates, commitCellEdit, and commitCellValueAt write nothing and emit nothing", () => {
    const onDataChange = vi.fn();
    const h = mountGrid([], { data: rows, onDataChange, readOnly: true });
    const before = h.store().getState().data;
    act(() => {
      h.actions().commitChange(editChange("0", { ...rows[0]!, name: "Changed" }, rows[0]!));
      h.actions().applyCellUpdates([{ viewRowIndex: 0, columnId: "name", value: "Changed" }], "edit");
      h.actions().commitCellEdit("Changed");
      h.actions().commitCellValueAt({ col: 0, row: 0 }, "Changed");
    });
    expect(h.store().getState().data).toBe(before);
    expect(onDataChange).not.toHaveBeenCalled();
  });
});

describe("history plugin against the store", () => {
  let historyApi: ReturnType<typeof useDataGridHistory<Row>> | null = null;

  function ControlledGrid() {
    const history = useDataGridHistory<Row>({});
    historyApi = history;
    let data: readonly Row[] | null = null;
    return (
      <DataGridProvider data={data ?? rows} columns={columns} getRowId={getRowId} plugins={[history.plugin]} onDataChange={(next) => (data = next)}>
        <DataGridRoot aria-label="Test" className="h-[360px]">
          <DataGridHeader />
          <DataGridBody />
          <StoreCapture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  function UncontrolledGrid() {
    const history = useDataGridHistory<Row>({});
    historyApi = history;
    return (
      <DataGridProvider defaultData={rows} columns={columns} getRowId={getRowId} plugins={[history.plugin]}>
        <DataGridRoot aria-label="Test" className="h-[360px]">
          <DataGridHeader />
          <DataGridBody />
          <StoreCapture />
        </DataGridRoot>
      </DataGridProvider>
    );
  }

  const prev = rows[0]!;
  const changed = { ...prev, name: "Changed" };

  it("undo and redo round-trip in a controlled grid, and its own emissions are not recorded", () => {
    render(<ControlledGrid />);
    act(() => store!.getState().actions.commitChange(editChange("0", changed, prev)));
    expect(data()[0]!.name).toBe("Changed");
    expect(historyApi!.canUndo).toBe(true);

    act(() => historyApi!.undo());
    expect(data()[0]!.name).toBe("Row 0");
    expect(historyApi!.canUndo).toBe(false);
    expect(historyApi!.historySize).toBe(0); // the undo's own emission (source "history") recorded nothing
    expect(historyApi!.canRedo).toBe(true);

    act(() => historyApi!.redo());
    expect(data()[0]!.name).toBe("Changed");
  });

  it("undo and redo round-trip in an uncontrolled grid (the store owns the data)", () => {
    render(<UncontrolledGrid />);
    act(() => store!.getState().actions.commitChange(editChange("0", changed, prev)));
    expect(data()[0]!.name).toBe("Changed");

    act(() => historyApi!.undo());
    expect(data()[0]!.name).toBe("Row 0");

    act(() => historyApi!.redo());
    expect(data()[0]!.name).toBe("Changed");
  });

  it("a read-only grid records nothing and does not undo", () => {
    function ReadOnlyGrid() {
      const history = useDataGridHistory<Row>({});
      historyApi = history;
      return (
        <DataGridProvider data={rows} columns={columns} getRowId={getRowId} plugins={[history.plugin]} readOnly>
          <DataGridRoot aria-label="Test" className="h-[360px]">
            <DataGridHeader />
            <DataGridBody />
            <StoreCapture />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    render(<ReadOnlyGrid />);
    act(() => store!.getState().actions.commitChange(editChange("0", changed, prev)));
    expect(data()[0]!.name).toBe("Row 0"); // the write was refused
    expect(historyApi!.canUndo).toBe(false);
    act(() => historyApi!.undo());
    expect(data()[0]!.name).toBe("Row 0");
  });
});

describe("fill plugin commands (mod+D / mod+R)", () => {
  // name values parse cleanly through the number column's fromText, so a cross-column copy
  // (fillRight) is deterministic to assert
  const fillRows: readonly Row[] = [
    { id: "0", name: "10", qty: 1 },
    { id: "1", name: "11", qty: 2 },
    { id: "2", name: "12", qty: 3 },
  ];

  function FillGrid({ readOnly = false, withPlugin = true }: { readOnly?: boolean; withPlugin?: boolean }) {
    const { plugin } = useDataGridFill();
    store = null;
    function Inner() {
      return (
        <DataGridProvider data={fillRows} columns={columns} getRowId={getRowId} plugins={withPlugin ? [plugin] : []} readOnly={readOnly}>
          <DataGridRoot aria-label="Test" className="h-[360px]">
            <DataGridHeader />
            <DataGridBody />
            <StoreCapture />
          </DataGridRoot>
        </DataGridProvider>
      );
    }
    return <Inner />;
  }

  function dispatch(action: "fillDown" | "fillRight") {
    const actions = store!.getState().actions;
    const preventDefault = vi.fn();
    act(() => {
      dispatchGridAction({
        action,
        actions,
        storeApi: store!,
        scrollRef: { current: null },
        scrollCellIntoView: vi.fn(),
        preventDefault,
      });
    });
    return preventDefault;
  }

  it("mod+D reaches the plugin command and fills the selection's top row downward", () => {
    render(<FillGrid />);
    const actions = store!.getState().actions;
    act(() => {
      actions.selectCellAt({ col: 0, row: 0 });
      actions.extendToAt({ col: 1, row: 1 }); // 2x2 selection: the top row fills down across both columns
    });
    const preventDefault = dispatch("fillDown");
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(data()[1]!.name).toBe(fillRows[0]!.name);
    expect(data()[1]!.qty).toBe(fillRows[0]!.qty);
  });

  it("mod+R reaches the plugin command and fills the selection's left column rightward", () => {
    render(<FillGrid />);
    const actions = store!.getState().actions;
    act(() => {
      actions.selectCellAt({ col: 0, row: 0 });
      actions.extendToAt({ col: 1, row: 0 }); // one row across both columns: the left column fills right
    });
    dispatch("fillRight");
    // the left column's text ("10") copied into the number column
    expect(data()[0]!.qty).toBe(10);
    expect(data()[0]!.name).toBe(fillRows[0]!.name);
  });

  it("a read-only grid lets the key through (no command, no preventDefault) and writes nothing", () => {
    render(<FillGrid readOnly />);
    const actions = store!.getState().actions;
    act(() => {
      actions.selectCellAt({ col: 0, row: 0 });
      actions.extendToAt({ col: 0, row: 1 });
    });
    const preventDefault = dispatch("fillDown");
    expect(preventDefault).not.toHaveBeenCalled();
    expect(data()[1]!.name).toBe(fillRows[1]!.name);
  });

  it("without the plugin mod+D and mod+R stay unbound", () => {
    render(<FillGrid withPlugin={false} />);
    const { keymap } = store!.getState();
    expect(keymap.fillDown).toBeUndefined();
    expect(keymap.fillRight).toBeUndefined();
  });
});

describe("command keys", () => {
  const run = () => {};
  it("a consumer command's keys bind it by default", () => {
    const merged = mergePluginKeymaps([], undefined, vi.fn(), { saveAll: { run, keys: ["mod+alt+s"] } });
    expect((merged as Record<string, unknown>)["saveAll"]).toEqual(["mod+alt+s"]);
  });

  it("the keymap prop wins over a command's keys", () => {
    const merged = mergePluginKeymaps([], { saveAll: ["mod+alt+k"] } as never, vi.fn(), { saveAll: { run, keys: ["mod+alt+s"] } });
    expect((merged as Record<string, unknown>)["saveAll"]).toEqual(["mod+alt+k"]);
  });

  it("a plugin command's keys act as the plugin's keymap entry, and its keymap entry wins", () => {
    const keyed = { name: "p", commands: { one: { run, keys: ["mod+alt+j"] } } };
    expect((mergePluginKeymaps([keyed], undefined, vi.fn()) as Record<string, unknown>)["one"]).toEqual(["mod+alt+j"]);
    const both = { ...keyed, keymap: { one: ["mod+alt+l"] } };
    expect((mergePluginKeymaps([both], undefined, vi.fn()) as Record<string, unknown>)["one"]).toEqual(["mod+alt+l"]);
  });

  it("a plugin command's key that a default binding holds is dropped with a warning", () => {
    const warn = vi.fn();
    const clash = { name: "p", commands: { one: { run, keys: ["mod+a"] } } };
    expect((mergePluginKeymaps([clash], undefined, warn) as Record<string, unknown>)["one"]).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe("plugin cellMenuItems", () => {
  const ctx = { rowId: "a", viewRowIndex: 0, columnId: "x", targetRowIds: ["a"], actions: {} as never };
  it("resolves in plugin order and isolates a throwing plugin", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const list = [
      { name: "a", cellMenuItems: () => [{ id: "a-item", label: "A" }] },
      { name: "b", cellMenuItems: () => { throw new Error("boom"); } },
      { name: "c", cellMenuItems: () => [{ id: "c-item", label: "C" }] },
    ];
    const items = pluginCellMenuItems(resolvePluginsList(list, {}, vi.fn()), ctx);
    expect(items.map((item) => item.id)).toEqual(["a-item", "c-item"]);
    await Promise.resolve();
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("sends the first throw of a plugin to reportError after the render that resolves the items", async () => {
    const reportError = vi.fn();
    vi.stubGlobal("reportError", reportError);
    const failure = new Error("boom");
    const list = [{ name: "b", cellMenuItems: () => { throw failure; } }];
    const plugins = resolvePluginsList(list, {}, vi.fn());
    expect(pluginCellMenuItems(plugins, ctx)).toEqual([]);
    pluginCellMenuItems(plugins, ctx);
    expect(reportError).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(reportError.mock.calls).toEqual([[failure]]);
    vi.unstubAllGlobals();
  });
});

describe("overlay ctx columnIndexOf", () => {
  it("maps a column id to its visible index and a hidden or unknown id to -1", () => {
    const seen = { name: 0, qty: 0, none: 0 };
    const Overlay = (ctx: { columnIndexOf: (id: string) => number }) => {
      seen.name = ctx.columnIndexOf("name");
      seen.qty = ctx.columnIndexOf("qty");
      seen.none = ctx.columnIndexOf("none");
      return null;
    };
    render(
      <DataGrid
        data={rows}
        columns={[{ ...columns[0]!, hidden: true }, columns[1]!]}
        getRowId={getRowId}
        plugins={[{ name: "idx", Overlay }]}
      />,
    );
    expect(seen).toEqual({ name: -1, qty: 0, none: -1 });
  });
});
