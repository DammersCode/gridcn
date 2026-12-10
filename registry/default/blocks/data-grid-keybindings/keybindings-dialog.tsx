"use client";

import { cn } from "@/lib/utils";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useDataGridKeymap, useDataGridLabels, type DataGridKeybindingsLabels, type DataGridLabels, type DeepPartialLabels, type GridCommand, type Keymap } from "@/registry/default/blocks/data-grid/data-grid";
import { KEYBINDING_CATEGORIES, categoryForAction, categoryLabel, type KeybindingCategory } from "./action-groups";
import { labelForAction } from "./action-labels";
import { withLocalLabels } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { BindingChips } from "./binding-label";
import { GRID_ATTR, useDataGridCommands, useDataGridHasSearch, useDataGridInstanceId, useDataGridSelector, viewShapeOf } from "@/registry/default/blocks/data-grid/data-grid-sdk";

const INSERT_ROW_ACTIONS: ReadonlySet<string> = new Set(["insertRowAbove", "insertRowBelow"]);

type WiredRowFactories = { createRow: boolean; duplicateRow: boolean; renderDetail: boolean; rowDelete: boolean; rowReorder: boolean; columnResize: boolean; columnReorder: boolean; sortable: boolean; cellMenu: boolean; search: boolean; hierarchy: boolean; headerFilter: boolean; link: boolean };

const COLUMN_MOVE_ACTIONS: ReadonlySet<string> = new Set(["moveColumnTowardStart", "moveColumnTowardEnd"]);
const COLUMN_SIZE_ACTIONS: ReadonlySet<string> = new Set(["widenColumn", "narrowColumn"]);
const HIERARCHY_ACTIONS: ReadonlySet<string> = new Set(["toggleGroupRow", "expandGroupRow", "collapseGroupRow"]);
const gridOf = (instanceId: string) => `[${GRID_ATTR.instance}="${CSS.escape(instanceId)}"]`;

function isWired(action: string, commands: Record<string, GridCommand> | null, factories: WiredRowFactories): boolean {
  if (commands?.[action]) return true;
  if (INSERT_ROW_ACTIONS.has(action)) return factories.createRow;
  if (action === "toggleDetail") return factories.renderDetail;
  if (action === "deleteRows") return factories.rowDelete;
  if (action === "moveRowsUp" || action === "moveRowsDown") return factories.rowReorder;
  if (COLUMN_MOVE_ACTIONS.has(action)) return factories.columnReorder;
  if (COLUMN_SIZE_ACTIONS.has(action)) return factories.columnResize;
  if (action === "addSort") return factories.sortable;
  if (action === "openCellMenu") return factories.cellMenu;
  if (action === "focusSearch") return factories.search;
  if (HIERARCHY_ACTIONS.has(action)) return factories.hierarchy;
  if (action === "openColumnFilter") return factories.headerFilter;
  if (action === "openLink") return factories.link;
  return action !== "duplicateRow" || factories.duplicateRow;
}

/** One always-on native clipboard shortcut not covered by the keymap (copy, cut, and paste are native browser events); labels come from `labels.keybindings.native*` (i18n). */
function nativeClipboardBindings(labels: DataGridLabels): { id: string; label: string; binding: string }[] {
  return [
    { id: "nativeCopy", label: labels.keybindings.nativeCopy, binding: "mod+c" },
    { id: "nativeCut", label: labels.keybindings.nativeCut, binding: "mod+x" },
    { id: "nativePaste", label: labels.keybindings.nativePaste, binding: "mod+v" },
  ];
}

/** A dialog row: either a keymap-driven `GridAction` (key = action name) or a native binding (key = its id). */
type KeymapRow = { key: string; label: string; bindings: string[] };

/** Every bound action in `keymap` plus the native clipboard bindings, grouped by category in {@link KEYBINDING_CATEGORIES} order; categories with no rows are omitted. Custom commands (`commands`) override a row's label and category. */
function groupKeymap(keymap: Keymap, labels: DataGridLabels, commands: Record<string, GridCommand> | null, factories: WiredRowFactories): { category: KeybindingCategory; rows: KeymapRow[] }[] {
  const byCategory = new Map<KeybindingCategory, KeymapRow[]>();
  const pushRow = (category: KeybindingCategory, row: KeymapRow) => {
    const list = byCategory.get(category) ?? [];
    list.push(row);
    byCategory.set(category, list);
  };

  for (const [action, bindings] of Object.entries(keymap)) {
    if (!bindings || bindings.length === 0 || !isWired(action, commands, factories)) continue;
    const command = commands?.[action];
    pushRow(command?.group ?? categoryForAction(action), {
      key: action,
      label: command?.label ?? labelForAction(action, labels),
      bindings,
    });
  }
  // copy, cut, and paste are native browser events, not keymap entries
  for (const { id, label, binding } of nativeClipboardBindings(labels)) {
    pushRow("clipboardFill", { key: id, label, bindings: [binding] });
  }

  return KEYBINDING_CATEGORIES.map((category) => ({ category, rows: byCategory.get(category) ?? [] })).filter(
    (group) => group.rows.length > 0,
  );
}

/** Props for {@link DataGridKeybindingsDialog}. */
export type DataGridKeybindingsDialogProps = {
  /** Controlled open state; omit for uncontrolled (internal) state. */
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** Uncontrolled initial open state; ignored when `open` is provided. */
  defaultOpen?: boolean | undefined;
  /** Rendered as the dialog's trigger (e.g. a `<Button>`); omit to drive `open` externally only. */
  trigger?: ReactElement | undefined;
  /** Merged into the dialog content root. */
  className?: string | undefined;
  /** Overrides the strings of the dialog. A key set to `undefined` keeps its default. */
  labels?: DeepPartialLabels<DataGridKeybindingsLabels> | undefined;
};

/**
 * Lists every bound `GridAction` that does something on the mounted grid, from its EFFECTIVE keymap (`DEFAULT_KEYMAP` merged
 * with the plugins' keymaps, then the `keymap` prop, via `useDataGridKeymap`) — never a hardcoded shortcut list, so
 * consumer overrides/extensions show up automatically. Grouped by category, platform-aware `<kbd>`
 * chips (⌘ on mac, Ctrl elsewhere; Space/arrow glyphs). Copy/Cut/Paste are appended separately since
 * they're native browser clipboard events, not part of the keymap.
 */
export function DataGridKeybindingsDialog(props: DataGridKeybindingsDialogProps): ReactNode {
  const { open, onOpenChange, defaultOpen, trigger, className, labels: localLabels } = props;
  const keymap = useDataGridKeymap();
  const gridLabels = useDataGridLabels();
  const labels = useMemo(() => withLocalLabels(gridLabels, "keybindings", localLabels), [gridLabels, localLabels]);
  const commands = useDataGridCommands();
  const createRow = useDataGridSelector((s) => s.createRow != null);
  const duplicateRow = useDataGridSelector((s) => s.duplicateRow != null);
  const renderDetail = useDataGridSelector((s) => s.renderDetail != null);
  const rowDelete = useDataGridSelector((s) => s.enableRowDelete);
  const rowReorder = useDataGridSelector((s) => s.rowMarkers === "reorder" || s.rowMarkers.startsWith("reorder-"));
  const columnResize = useDataGridSelector((s) => s.enableColumnResize);
  const columnReorder = useDataGridSelector((s) => s.enableColumnReorder);
  const sortable = useDataGridSelector((s) => s.visibleColumns.some((column) => column.sortable !== false));
  const search = useDataGridHasSearch();
  const hierarchy = useDataGridSelector((s) => viewShapeOf(s) !== null);
  const link = useDataGridSelector((s) => s.visibleColumns.some((column) => s.cellTypes[column.type ?? "text"]?.href != null));
  // the context menu and the header filter slot leave no store state: read the page when the dialog opens
  const [cellMenu, setCellMenu] = useState(false);
  const [headerFilter, setHeaderFilter] = useState(false);
  const instanceId = useDataGridInstanceId();
  const readPage = useCallback(() => {
    setCellMenu(document.querySelector(`[data-slot="context-menu-trigger"] ${gridOf(instanceId)}`) !== null);
    setHeaderFilter(document.querySelector(`${gridOf(instanceId)} [${GRID_ATTR.headerFilterTrigger}]`) !== null);
  }, [instanceId]);
  useEffect(() => {
    if (open !== false) readPage();
  }, [open, readPage]);
  const handleOpenChange = (next: boolean) => {
    if (next) readPage();
    onOpenChange?.(next);
  };
  const groups = useMemo(() => groupKeymap(keymap, labels, commands, { createRow, duplicateRow, renderDetail, rowDelete, rowReorder, columnResize, columnReorder, sortable, cellMenu, search, hierarchy, headerFilter, link }), [keymap, labels, commands, createRow, duplicateRow, renderDetail, rowDelete, rowReorder, columnResize, columnReorder, sortable, cellMenu, search, hierarchy, headerFilter, link]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange} defaultOpen={defaultOpen}>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent showCloseButton={false} className={cn("flex max-h-[80vh] max-w-lg flex-col sm:max-w-lg", className)} data-slot="data-grid-keybindings-dialog">
        <DialogHeader>
          <DialogTitle>{labels.keybindings.title}</DialogTitle>
          <DialogDescription>{labels.keybindings.description}</DialogDescription>
        </DialogHeader>
        {/* The header stays put; the masked list scrolls inside a wrapper that draws its focus ring. */}
        <div className="-mx-2 flex min-h-0 flex-col rounded-md has-focus-visible:ring-2 has-focus-visible:ring-ring/50 forced-colors:has-focus-visible:outline-2 forced-colors:has-focus-visible:outline-[Highlight]">
          <div role="region" aria-label={labels.keybindings.title} tabIndex={0} className="flex min-h-0 flex-col gap-4 overflow-y-auto px-2 outline-none supports-[animation-timeline:scroll()]:scroll-fade-y">
            {groups.map(({ category, rows }) => (
              <section key={category} data-keybindings-category={category}>
                <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{categoryLabel(category, labels)}</h3>
                <ul className="flex flex-col gap-1">
                  {rows.map((row) => (
                    <li key={row.key} data-keybindings-action={row.key} className="flex items-center justify-between gap-4 py-0.5">
                      <span className="text-foreground">{row.label}</span>
                      <div className="flex items-center gap-2">
                        {row.bindings.map((binding) => (
                          <BindingChips key={binding} binding={binding} />
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
        <DialogClose render={<Button variant="ghost" size="icon-sm" className="absolute top-2 end-2" aria-label={labels.keybindings.close} />}>
          <XIcon />
        </DialogClose>
      </DialogContent>
    </Dialog>
  );
}
