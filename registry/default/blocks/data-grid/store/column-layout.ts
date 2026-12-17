import type { ColumnLayout, ColumnPin } from "../types";
import { clampColumnWidth } from "../columns/resolve-column-width";
import { repairGroupOrder, type ColumnGroupModel } from "../columns/column-groups";
import { readColumnPin } from "../columns/column-pin";
import type { createWarnOnce } from "../is-dev";
import type { AnyColumnDef } from "./types";
import { isRecord } from "../lib/typed";

type WarnOnce = ReturnType<typeof createWarnOnce>;

/** Column ids with `hidden: true` in their def; seeds `hiddenColumns` for the columns that are new. */
export function defHiddenColumnIds(columns: readonly AnyColumnDef[]): string[] {
  return columns.filter((c) => c.hidden).map((c) => c.id);
}

const readPinSilently = (pin: unknown) => readColumnPin(pin, () => {});

/** The `start` and `end` pins of `columns` by id; built with `Object.fromEntries` so that a column id such as `__proto__` stays an own key. */
export function pinsOf(columns: readonly AnyColumnDef[]): Record<string, ColumnPin> {
  return Object.fromEntries(columns.flatMap((c) => (c.pin === "start" || c.pin === "end" ? [[c.id, c.pin] as const] : [])));
}

/** The first column id whose def `pin` or `hidden` differs between two `columns` arrays and from the runtime value, with the field that differs. */
export function firstChangedSeedField(
  previous: readonly AnyColumnDef[],
  next: readonly AnyColumnDef[],
  runtime: { columns: readonly AnyColumnDef[]; hiddenColumns: readonly string[] },
): { id: string; field: "pin" | "hidden" } | null {
  const before = new Map(previous.map((c) => [c.id, c]));
  const runtimePins = new Map(runtime.columns.map((c) => [c.id, c.pin]));
  const runtimeHidden = new Set(runtime.hiddenColumns);
  for (const def of next) {
    const old = before.get(def.id);
    if (!old) continue;
    const pin = readPinSilently(def.pin);
    if (readPinSilently(old.pin) !== pin && pin !== runtimePins.get(def.id)) return { id: def.id, field: "pin" };
    const hidden = Boolean(def.hidden);
    if (Boolean(old.hidden) !== hidden && hidden !== runtimeHidden.has(def.id)) return { id: def.id, field: "hidden" };
  }
  return null;
}

/** `columns` with the `pin` of each id in `known` taken from the known column; the array itself when no pin differs. */
export function carryRuntimePins(columns: readonly AnyColumnDef[], known: ReadonlyMap<string, AnyColumnDef>): readonly AnyColumnDef[] {
  let carried: AnyColumnDef[] | null = null;
  columns.forEach((def, index) => {
    const pin = known.get(def.id)?.pin;
    if (!known.has(def.id) || pin === def.pin) return;
    carried ??= [...columns];
    carried[index] = { ...def, pin };
  });
  return carried ?? columns;
}

/** `columnOrder` completed for `columns`: unknown ids drop out, def ids it lacks follow in def order, and `groups` stay contiguous. */
export function completeColumnOrder(columns: readonly AnyColumnDef[], columnOrder: readonly string[] | null, groups?: ColumnGroupModel | null): string[] {
  return repairGroupOrder(completeUngroupedOrder(columns, columnOrder), groups ?? null);
}

/** `order` without unknown ids, with each def id it lacks placed after its def predecessor. */
export function withColumnsAtDefPlace(order: readonly string[], columns: readonly AnyColumnDef[]): string[] {
  const defIds = new Set(columns.map((c) => c.id));
  const placed = order.filter((id) => defIds.has(id));
  const seen = new Set(placed);
  columns.forEach((column, i) => {
    if (seen.has(column.id)) return;
    seen.add(column.id);
    const previous = columns[i - 1];
    placed.splice(previous ? placed.indexOf(previous.id) + 1 : 0, 0, column.id);
  });
  return placed;
}

/** `ids` without the ids that `columns` lacks; the array itself when none drops. */
export function keepIds(ids: readonly string[], columns: readonly AnyColumnDef[]): readonly string[] {
  const known = new Set(columns.map((c) => c.id));
  const kept = ids.filter((id) => known.has(id));
  return kept.length === ids.length ? ids : kept;
}

function completeUngroupedOrder(columns: readonly AnyColumnDef[], columnOrder: readonly string[] | null): string[] {
  const defIds = columns.map((c) => c.id);
  if (!columnOrder) return defIds;
  const known = new Set(defIds);
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const id of columnOrder) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  for (const id of defIds) if (!seen.has(id)) ordered.push(id);
  return ordered;
}

/**
 * Visible columns in display order (start-pinned, unpinned, end-pinned). Visibility reads
 * `hiddenColumns` alone — a def-level `hidden: true` is honored only through that set's seeding —
 * so `setColumnHidden(id, false)` re-shows a def-hidden column. A new `columns` array seeds the def's
 * flag for an id the grid has not seen; a known id keeps its runtime visibility.
 */
export function computeVisibleColumns(
  columns: readonly AnyColumnDef[],
  columnOrder: readonly string[] | null,
  hiddenColumns: readonly string[],
  groups?: ColumnGroupModel | null,
): readonly AnyColumnDef[] {
  const byId = new Map(columns.map((c) => [c.id, c] as const));
  const hidden = new Set(hiddenColumns);
  const ordered = completeColumnOrder(columns, columnOrder, groups)
    .flatMap((id) => byId.get(id) ?? [])
    .filter((c) => !hidden.has(c.id));
  const left = ordered.filter((c) => c.pin === "start");
  const right = ordered.filter((c) => c.pin === "end");
  const middle = ordered.filter((c) => c.pin !== "start" && c.pin !== "end");
  return [...left, ...middle, ...right];
}

/** Builds the `ColumnLayout` snapshot passed to `onColumnLayoutChange` — see that prop's doc comment. */
export function computeColumnLayout(
  columns: readonly AnyColumnDef[],
  columnOrder: string[] | null,
  columnWidths: Record<string, number>,
  hiddenColumns: readonly string[],
  groups?: ColumnGroupModel | null,
): ColumnLayout {
  const pins = pinsOf(columns);
  return {
    widths: { ...columnWidths },
    order: completeColumnOrder(columns, columnOrder, groups),
    pins,
    hidden: [...hiddenColumns],
  };
}

/**
 * The parts a layout write-back can supply: `order: null` means "follow the def order" (the
 * store's `columnOrder` state), and the lists can be readonly (the store's `hiddenColumns` state).
 */
export type ColumnLayoutParts = {
  widths?: Record<string, number> | undefined;
  order?: string[] | null | undefined;
  pins?: Record<string, ColumnPin> | undefined;
  hidden?: readonly string[] | undefined;
};

/**
 * Normalizes a (partial) layout against `columns`: unknown column ids are dropped from every part,
 * `order` gets missing ids appended in def order (a layout from before a column was added still
 * renders that column), widths pass through `clampColumnWidth`, and a `pinnable: false`
 * column keeps the pin of its definition whatever the given pins say. Size is bounded by the
 * column count, so a hostile input cannot allocate past it. Runs for `defaultColumnLayout`, `columnLayout`, `setColumnLayout`, and URL input.
 */
export function normalizeColumnLayout(
  columns: readonly AnyColumnDef[],
  parts: ColumnLayoutParts,
  hiddenColumns: string[],
  groups?: ColumnGroupModel | null,
  warnOnce?: WarnOnce,
): { columns: readonly AnyColumnDef[]; columnWidths: Record<string, number>; columnOrder: string[] | null; hiddenColumns: string[] } {
  const stringList = (value: unknown): string[] | null => (Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : null);
  const pins = isRecord(parts.pins) ? parts.pins : null;
  const nextColumns = pins
    ? columns.map((c) => {
        if (!columnFlag(c, "pinnable")) return c;
        const pin = readColumnPin(pins[c.id], warnOnce);
        // The given pins map is authoritative: a column it does not pin drops a stale pin.
        return pin === "start" || pin === "end" ? { ...c, pin } : c.pin ? { ...c, pin: undefined } : c;
      })
    : columns;
  const widths = isRecord(parts.widths) ? parts.widths : null;
  const columnWidths: Record<string, number> = Object.fromEntries(
    columns.flatMap((column) => {
      const width = widths?.[column.id];
      return typeof width === "number" && Number.isFinite(width) ? [[column.id, clampColumnWidth(column, width)] as const] : [];
    }),
  );
  const known = new Set(columns.map((c) => c.id));
  const order = stringList(parts.order);
  const savedHidden = stringList(parts.hidden);
  const nextHidden = savedHidden ? savedHidden.filter((id) => known.has(id)) : [...hiddenColumns];
  // A def-hidden column the saved order does not list was added after the save; its def flag wins.
  if (order) for (const id of hiddenColumns) if (!order.includes(id) && !nextHidden.includes(id)) nextHidden.push(id);
  return {
    columns: nextColumns,
    columnWidths,
    columnOrder: order ? completeColumnOrder(columns, order, groups) : null,
    hiddenColumns: nextHidden,
  };
}

/** A stored layout is untrusted: `null` or a primitive from `JSON.parse` counts as no layout. */
export const isColumnLayoutObject = (layout: unknown): layout is Partial<ColumnLayout> => layout !== null && typeof layout === "object";

/** A stored layout with every wrong-shaped part set to `undefined`, so the caller's `??` fallbacks keep the current state. */
export function sanitizeColumnLayout(layout: Partial<ColumnLayout>): { [K in keyof ColumnLayout]?: ColumnLayout[K] | undefined } {
  return {
    widths: isRecord(layout.widths) ? layout.widths : undefined,
    order: layout.order === null || Array.isArray(layout.order) ? layout.order : undefined,
    pins: isRecord(layout.pins) ? layout.pins : undefined,
    hidden: Array.isArray(layout.hidden) ? layout.hidden : undefined,
  };
}
/**
 * Seeds `columnWidths`/`columnOrder`/`hiddenColumns`/per-column `pin` from `defaultColumnLayout` at
 * store-creation time only (never re-applied - see the sync prop's doc comment). Partial layouts
 * are fine: any field omitted keeps today's def-derived default.
 */
export function applyDefaultColumnLayout(
  columns: readonly AnyColumnDef[],
  hiddenColumns: string[],
  layout: Partial<ColumnLayout> | undefined,
  groups?: ColumnGroupModel | null,
): { columns: readonly AnyColumnDef[]; columnWidths: Record<string, number>; columnOrder: string[] | null; hiddenColumns: string[] } {
  if (!isColumnLayoutObject(layout)) return { columns, columnWidths: {}, columnOrder: null, hiddenColumns };
  return normalizeColumnLayout(columns, layout, hiddenColumns, groups);
}

/** Whether two {@link ColumnLayout} snapshots hold the same widths, order, pins, and hidden ids (structural). */
export function layoutSnapshotsEqual(a: ColumnLayout, b: ColumnLayout): boolean {
  const aWidthIds = Object.keys(a.widths);
  if (aWidthIds.length !== Object.keys(b.widths).length) return false;
  for (const id of aWidthIds) if (a.widths[id] !== b.widths[id]) return false;
  if (a.order.length !== b.order.length) return false;
  for (let i = 0; i < a.order.length; i++) if (a.order[i] !== b.order[i]) return false;
  const aPinIds = Object.keys(a.pins);
  if (aPinIds.length !== Object.keys(b.pins).length) return false;
  for (const id of aPinIds) if (a.pins[id] !== b.pins[id]) return false;
  if (a.hidden.length !== b.hidden.length) return false;
  for (let i = 0; i < a.hidden.length; i++) if (a.hidden[i] !== b.hidden[i]) return false;
  return true;
}

/** A column's own `resizable`/`reorderable`/`pinnable` flag, defaulted true when absent. */
export function columnFlag(column: AnyColumnDef | undefined, key: "resizable" | "reorderable" | "pinnable"): boolean {
  return column?.[key] ?? true;
}
