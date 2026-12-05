import { toSafeText } from "../cell-types/safe-text";
import type { ExpandedRule, ExpandedState, GroupKey, GroupPathSegment } from "../group-types";
import type { AnyColumnDef } from "./types";
declare const process: { env: { NODE_ENV?: string | undefined } };

export const GROUP_ID_PREFIX = "__group:";
/** The most `groupBy` levels that the grid applies. */
export const MAX_GROUP_LEVELS = 4;
export const MAX_EXPANDED_IDS = 10_000;

/** An `ExpandedState` with every group, parent, or detail row closed. */
export const COLLAPSED: ExpandedState = { mode: "collapsed", ids: [] };
export const EXPANDED: ExpandedState = { mode: "expanded", ids: [] };
/** The seed of a grid with `isExpandedByDefault` and no other expanded state. */
export const RULE: ExpandedState = { mode: "rule", ids: [] };
export const NO_GROUPS: readonly string[] = [];

/** Whether `rowId` names a group row. */
export function isGroupRowId(rowId: string): boolean {
  return rowId.startsWith(GROUP_ID_PREFIX);
}

/** The text a key contributes to a group id; the empty group has none. */
export function groupKeyText(key: GroupKey): string {
  return key === null ? "" : toSafeText(key);
}

const TEXT_RUN = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]|[^\uD800-\uDFFF]+/g;

// encodeURIComponent throws on a lone surrogate and never emits `%u`, so `%u` plus its 4 hex digits stays distinct.
export const encodeIdText = (text: string): string => {
  try {
    return encodeURIComponent(text);
  } catch {
    return text.replace(TEXT_RUN, (run) => (run.length === 1 && run >= "\uD800" && run <= "\uDFFF" ? `%u${run.charCodeAt(0).toString(16).toUpperCase()}` : encodeURIComponent(run)));
  }
};

/** The id of the group at the end of `path`: one `column=key` segment per level, percent-encoded so a value cannot forge another id. */
export function groupIdOf(path: readonly GroupPathSegment[]): string {
  return GROUP_ID_PREFIX + path.map((s) => `${encodeIdText(s.columnId)}=${encodeIdText(groupKeyText(s.key))}`).join("/");
}

/** The stored value as a group key: empty values form the one empty group, other primitives keep their type, anything else keys by its text. */
export function groupKeyOf(value: unknown): GroupKey {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return toSafeText(value);
}

/** The requested group columns that name a known, groupable column, once each, at most {@link MAX_GROUP_LEVELS}. Returns `requested` itself when nothing dropped. */
export function normalizeGroupBy(requested: readonly string[] | undefined, columns: readonly AnyColumnDef[], warn?: (key: string, message: string) => void): readonly string[] {
  if (!requested || requested.length === 0) return NO_GROUPS;
  const groupable = new Set(columns.filter((c) => c.groupable !== false).map((c) => c.id));
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of requested) {
    if (typeof id === "string" && groupable.has(id) && !kept.includes(id) && kept.length < MAX_GROUP_LEVELS) kept.push(id);
    else if (process.env.NODE_ENV !== "production" && warn) dropped.push(toSafeText(id).slice(0, 64));
  }
  if (process.env.NODE_ENV !== "production" && warn && dropped.length > 0) {
    warn("groupBy drops", `groupBy drops ${dropped.map((id) => JSON.stringify(id)).join(", ")}: each id must name a groupable column, once, at most ${MAX_GROUP_LEVELS} levels`);
  }
  if (kept.length === 0) return NO_GROUPS;
  return kept.length === requested.length && kept.every((id, i) => id === requested[i]) ? requested : kept;
}

export function sameGroupBy(a: readonly string[], b: readonly string[]): boolean {
  return a === b || (a.length === b.length && a.every((id, i) => id === b[i]));
}

/** The mode part of an untrusted expanded state: a bad mode or depth reads as collapsed, depth `Infinity` as expanded. */
function modeOf(value: { mode?: unknown; depth?: unknown }, onBadDepth?: (depth: unknown) => void): { mode: "collapsed" | "expanded" | "rule" } | { mode: "depth"; depth: number } {
  const { mode, depth } = value;
  if (mode === "expanded" || mode === "rule") return { mode };
  if (mode !== "depth") return { mode: "collapsed" };
  if (depth === Infinity) return { mode: "expanded" };
  if (typeof depth === "number" && Number.isInteger(depth) && depth >= 0) return { mode: "depth", depth };
  onBadDepth?.(depth);
  return { mode: "collapsed" };
}

const EMPTY_BY_MODE = { collapsed: COLLAPSED, expanded: EXPANDED, rule: RULE } as const;

/** An {@link ExpandedState} from untrusted input: a bad mode reads as collapsed, ids are unique strings, at most {@link MAX_EXPANDED_IDS}. `onCut` runs when ids were cut, `onBadDepth` when a bad depth read as collapsed. */
export function normalizeExpanded(value: unknown, onCut?: () => void, onBadDepth?: (depth: unknown) => void): ExpandedState {
  if (value === null || typeof value !== "object") return COLLAPSED;
  const { ids } = value as { ids?: unknown }; // a persisted value is a consumer-supplied shape, read through narrow views
  const mode = modeOf(value as { mode?: unknown; depth?: unknown }, onBadDepth); // same narrow view
  if (!Array.isArray(ids) || ids.length === 0) return mode.mode === "depth" ? ({ ...mode, ids: [] } as ExpandedState) : EMPTY_BY_MODE[mode.mode]; // ids and mode are validated just above
  const unique = new Set<string>();
  for (const id of ids) {
    if (typeof id !== "string") continue;
    if (unique.size >= MAX_EXPANDED_IDS && !unique.has(id)) {
      onCut?.();
      break;
    }
    unique.add(id);
  }
  return { ...mode, ids: [...unique] } as ExpandedState; // ids are validated strings
}

/** {@link normalizeExpanded} for detail rows, which open by id only: `"depth"` and `"rule"` read as collapsed, and `onMode` runs. */
export function normalizeDetailExpanded(value: unknown, onCut?: () => void, onMode?: () => void): ExpandedState {
  const expanded = normalizeExpanded(value, onCut);
  if (expanded.mode === "collapsed" || expanded.mode === "expanded") return expanded;
  onMode?.();
  return COLLAPSED;
}

const depthOf = (expanded: ExpandedState): number => (expanded.mode === "depth" ? expanded.depth : -1);

/** The warning for a mode `"depth"` whose depth is no whole number from 0. */
export const badDepthMessage = (depth: unknown): string => `expanded mode "depth" takes a whole number from 0 as depth; got ${typeof depth === "number" ? depth : typeof depth}, so the grid reads it as mode "collapsed". Pass a whole number, or mode "expanded" for every level.`;

export function sameExpanded(a: ExpandedState, b: ExpandedState): boolean {
  if (a === b) return true;
  if (a.mode !== b.mode || depthOf(a) !== depthOf(b) || a.ids.length !== b.ids.length) return false;
  const ids = new Set(a.ids);
  return b.ids.every((id) => ids.has(id));
}

/** Whether the detail row `id` is open under `expanded`, whose mode is `"collapsed"` or `"expanded"`. For many lookups use {@link expandedTest}. */
export function isExpanded(expanded: ExpandedState, id: string): boolean {
  return expanded.ids.includes(id) === (expanded.mode === "collapsed");
}

const laidRules = new WeakMap<ExpandedRule, { read: ExpandedRule; laid: Map<string, boolean> }>();

/** `rule` with the answer it gave each row at the last layout kept, so a reader agrees with what is shown; a row not laid out asks `rule`. */
export function laidRuleOf(rule: ExpandedRule | undefined): ExpandedRule | undefined {
  return (rule && laidRules.get(rule)?.read) ?? rule;
}

/** `rule` that keeps each answer of the last layout for {@link laidRuleOf}. */
export function recordingRule(rule: ExpandedRule): ExpandedRule {
  const laid = new Map<string, boolean>();
  const recording: ExpandedRule = (ctx) => {
    const open = rule(ctx);
    laid.set(ctx.rowId, open);
    return open;
  };
  laidRules.set(recording, { read: (ctx) => laid.get(ctx.rowId) ?? recording(ctx), laid });
  return recording;
}

/** Whether the group row or tree parent `id` at the 1-based `level` is open; `row` is its data row, `undefined` for a group row. */
export type OpenTest = (id: string, level: number, row?: unknown) => boolean;

const closedByDefault: ExpandedRule = () => false;

/** A membership test for one flatten: the ids become a set once, and each id flips the default of the mode. */
export function expandedTest(expanded: ExpandedState, rule: ExpandedRule = closedByDefault): OpenTest {
  // A layout asks the recording rule itself, so the answers of rows it no longer shows go.
  laidRules.get(rule)?.laid.clear();
  const depth = depthOf(expanded);
  const base: OpenTest =
    expanded.mode === "expanded" ? () => true : expanded.mode === "collapsed" ? () => false : expanded.mode === "depth" ? (_id, level) => level <= depth : (rowId, level, row) => rule({ rowId, row, level });
  if (expanded.ids.length === 0) return base;
  const ids = new Set(expanded.ids);
  return (id, level, row) => ids.has(id) !== base(id, level, row);
}

/** `expanded` with each id that `renames` maps carried to its new id; `expanded` itself when no id is renamed. */
export function renameExpandedIds(expanded: ExpandedState, renames: ReadonlyMap<string, string>): ExpandedState {
  if (!expanded.ids.some((id) => renames.has(id))) return expanded;
  return { ...expanded, ids: [...new Set(expanded.ids.map((id) => renames.get(id) ?? id))] };
}

/** `expanded` with the group `id` flipped. */
export function toggleExpanded(expanded: ExpandedState, id: string): ExpandedState {
  if (expanded.ids.length >= MAX_EXPANDED_IDS && !expanded.ids.includes(id)) return expanded;
  const ids = expanded.ids.includes(id) ? expanded.ids.filter((x) => x !== id) : [...expanded.ids, id];
  return { ...expanded, ids };
}
