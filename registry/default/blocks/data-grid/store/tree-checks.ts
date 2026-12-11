import { serverSpecOf } from "../server-spec";
import { CompactSelection } from "../selection/compact-selection";
import type { CheckDecision, CheckRule, TreeChecks } from "./checked-rows";
import { fullViewOf, pageStartOf } from "./compute";
import { hiddenCheckedRowsActive, keepsCheckedRows, MAX_HIDDEN_CHECKED_ROWS } from "./hidden-checked-rows";
import { nextAnnouncement } from "./announcements";
import { viewHoldsUnloadedRows } from "./check-actions";
import type { DataGridSelectedRows } from "./selected-rows";
import { serverTreeBuildOf } from "./server-tree-view";
import { treeBuildOf, treeLeavesOf } from "./tree-view-dispatch";
import type { DataGridStoreState } from "./types";
import { clientSearchNarrows } from "./view-filters";
import { dataIndexOf } from "./view-rows";
import { warnerOf } from "./group-view";
import { isDataRowSelectable } from "./selectable-rows";
import { hasActiveFilters } from "../sort-filter/filter-tree";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type Rule = CheckRule;

/** The store fields that a tree check decision reads. */
export type CheckSource = { viewIndex: readonly number[] } & Pick<
  DataGridStoreState,
  "data" | "getRowId" | "treeChecks" | "checkSubtree" | "selection" | "dataWrite" | "checkedRowsLifetime" | "sortMode" | "filterMode" | "totalRowCount" | "filterState" | "filterJoin" | "sortState" | "searchText" | "searchMode" | "isRowSelectable"
>;

/** A store patch, `null` when the rule would pass the decision cap, `undefined` when the view is no tree. */
export type CheckPatch = Pick<DataGridStoreState, "treeChecks" | "selection"> | null | undefined;

const EMPTY_RULE: Rule = { all: false, decisions: new Map(), paths: new Map() };
const NONE: readonly never[] = [];

type Model = {
  n: number;
  parent: Int32Array;
  id: (i: number) => string | undefined;
  idx: ReadonlyMap<string, number>;
  /** Every row the tree keeps, each parent before its descendants. */
  order: readonly number[];
  /** 1 for every row of the tree. */
  inTree: Uint8Array;
  /** 1 for every row the shown page keeps. */
  kept: Uint8Array;
  /** Calls `visit` for `row` and each of its descendants. */
  subtree: (row: number, visit: (i: number) => void) => void;
  server: { expandable: Uint8Array; expanded: Uint8Array } | null;
  /** A client tree without `checkSubtree`: each row keeps its own check, and a parent passes nothing to its descendants. */
  flat: boolean;
};

function modelOf(data: readonly unknown[], view: readonly number[], getRowId: (row: unknown, index: number) => string, flat = false): Model | undefined {
  const full = fullViewOf(view);
  const build = treeBuildOf(full);
  const n = data.length;
  const kept = new Uint8Array(n);
  const inTree = new Uint8Array(n);
  if (build) {
    const order = treeLeavesOf(full) ?? [];
    for (const i of order) inTree[i] = 1;
    let from = 0;
    let to = order.length;
    if (full !== view && view.length > 0) {
      // A page holds whole root subtrees, so its kept rows run from its first row to the first row of the next page.
      from = order.indexOf((view[0] ?? -1));
      const next = full[pageStartOf(view) + view.length];
      to = next === undefined ? order.length : order.indexOf(next);
    } else if (full !== view) to = 0;
    for (let k = from; k < to; k++) kept[(order[k] ?? 0)] = 1;
    const { childStart, childList } = build.index;
    const subtree = (row: number, visit: (i: number) => void) => {
      const stack = [row];
      for (let i = stack.pop(); i !== undefined; i = stack.pop()) {
        visit(i);
        for (let c = (childStart[i] ?? 0); c < (childStart[i + 1] ?? 0); c++) stack.push((childList[c] ?? 0));
      }
    };
    return { n, parent: build.parentIndex, id: build.rowId, idx: build.idToIndex, order, inTree, kept, subtree, server: null, flat };
  }
  const built = serverTreeBuildOf(full);
  if (!built) return undefined;
  const { layout } = built;
  kept.fill(1);
  inTree.fill(1);
  const subtree = (row: number, visit: (i: number) => void) => {
    visit(row);
    for (let i = row + 1; i < n && (layout.level[i] ?? 0) > (layout.level[row] ?? 0); i++) visit(i);
  };
  return { n, parent: layout.parentViewRow, id: (i) => (data[i] === undefined ? undefined : getRowId(data[i], i)), idx: built.idToIndex, order: full, inTree, kept, subtree, server: layout, flat: false };
}

/** Decision per row: 0 none, 1 unchecked, 2 checked, 3 exact. */
function decisionsOf(m: Model, rule: Rule): Int8Array {
  const dec = new Int8Array(m.n);
  for (const [id, kind] of rule.decisions) {
    const i = m.idx.get(id);
    if (i !== undefined && i < m.n) dec[i] = kind === 0 ? 1 : kind === 1 ? 2 : 3;
  }
  return dec;
}

function ownStates(m: Model, rule: Rule, dec: Int8Array): Int8Array {
  const own = new Int8Array(m.n).fill(-1);
  const chain: number[] = [];
  for (let start = 0; start < m.n; start++) {
    for (let i = start; i >= 0 && (own[i] ?? 0) < 0; i = (m.parent[i] ?? -1)) chain.push(i);
    for (let i = chain.pop(); i !== undefined; i = chain.pop()) {
      const p = (m.parent[i] ?? -1);
      own[i] = dec[i] ? (dec[i] === 1 ? 0 : 1) : p < 0 || m.flat ? (rule.all ? 1 : 0) : dec[p] === 3 ? 0 : (own[p] ?? 0);
    }
  }
  return own;
}

function decidedOf(rule: Rule): boolean {
  for (const kind of rule.decisions.values()) if (kind) return true;
  return false;
}

// Bit 1 checked, bit 2 unchecked, so 3 is mixed.
function aggregateOf(m: Model, rule: Rule, own: Int8Array, neutral: Uint8Array | null): { agg: Uint8Array; remembered: string[] } {
  const agg = new Uint8Array(m.n);
  for (const i of m.order) if (m.kept[i]) agg[i] = neutral?.[i] ? 0 : own[i] ? 1 : 2;
  const remembered: string[] = [];
  for (const [id, kind] of rule.decisions) {
    if (m.idx.has(id)) continue;
    const held = rule.paths.get(id)?.map((ancestor) => m.idx.get(ancestor)).find((i) => i !== undefined);
    if (held !== undefined) agg[held] = (agg[held] ?? 0) | (kind === 0 ? 2 : 1);
    else if (kind !== 0 && m.server) remembered.push(id);
  }
  for (let k = m.flat ? -1 : m.order.length - 1; k >= 0; k--) {
    const i = (m.order[k] ?? 0);
    const p = (m.parent[i] ?? -1);
    if (m.kept[i] && p >= 0) agg[p] = (agg[p] ?? 0) | (agg[i] ?? 0);
  }
  return { agg, remembered };
}

function collectKept(m: Model, agg: Uint8Array, own: Int8Array, neutral: Uint8Array | null) {
  const checked: number[] = [];
  const checkedIds: string[] = [];
  const mixedIds: string[] = [];
  let allKept = true;
  let unloaded = false;
  for (const i of m.order) {
    if (!m.kept[i] || neutral?.[i]) continue;
    const id = m.id(i);
    if (agg[i] !== 1) allKept = false;
    if (id === undefined) unloaded ||= own[i] === 1;
    else if (agg[i] === 1) {
      checked.push(i);
      checkedIds.push(id);
      if (m.server?.expandable[i] && !m.server.expanded[i]) unloaded = true;
    } else if (agg[i] === 3 && own[i] && m.server) mixedIds.push(id);
  }
  return { checked, checkedIds, mixedIds, allKept, unloaded };
}

/** The rows that show no check of their own: unselectable, and not checked by an explicit decision. */
function neutralOf(s: CheckSource, m: Model, rule: Rule): Uint8Array | null {
  if (!s.isRowSelectable) return null;
  const dec = decisionsOf(m, rule);
  const neutral = new Uint8Array(m.n);
  for (let i = 0; i < m.n; i++) if (m.inTree[i] && (dec[i] ?? 0) < 2 && m.id(i) !== undefined && !isDataRowSelectable(s, i)) neutral[i] = 1;
  return neutral;
}

function evaluate(m: Model, rule: Rule, view: readonly number[], remembers: boolean, neutral: Uint8Array | null): TreeChecks {
  const dec = decisionsOf(m, rule);
  const own = ownStates(m, rule, dec);
  const { agg, remembered } = aggregateOf(m, rule, own, neutral);
  const { checked, checkedIds, mixedIds, allKept, unloaded } = collectKept(m, agg, own, neutral);
  if (remembers && !m.server) {
    for (let i = 0; i < m.n; i++) {
      const id = own[i] && !m.kept[i] && !neutral?.[i] ? m.id(i) : undefined;
      if (id !== undefined) remembered.push(id);
    }
  }
  const mixed: number[] = [];
  for (let v = 0; v < view.length; v++) if (agg[(view[v] ?? -1)] === 3) mixed.push(v);
  return {
    ...rule,
    view,
    checked,
    checkedIds,
    mixed: CompactSelection.fromArray(mixed),
    remembered,
    mixedIds,
    allKept: allKept && checked.length > 0,
    decided: decidedOf(rule),
    count: unloaded || (m.server && rule.all) ? null : checked.length + remembered.length,
  };
}

/** The minimal rule whose own states are `desired`, plus a decision for each `forced` row; rows in `touched` lose an exact decision, and a server decision below one of them goes. */
function ruleOf(m: Model, prev: Rule, dec: Int8Array, desired: Int8Array, touched: Uint8Array, forced: Uint8Array, all: boolean): Rule | null {
  const decisions = new Map<string, CheckDecision>();
  const paths = new Map<string, readonly string[]>();
  const exact = (i: number) => dec[i] === 3 && !touched[i] && desired[i] === 1;
  for (let i = 0; i < m.n; i++) {
    const p = (m.parent[i] ?? -1);
    const inherited = p < 0 || m.flat ? (all ? 1 : 0) : exact(p) ? 0 : (desired[p] ?? 0);
    const id = m.id(i);
    if (id === undefined) {
      desired[i] = inherited;
      continue;
    }
    if (!exact(i) && desired[i] === inherited && !forced[i]) continue;
    decisions.set(id, exact(i) ? 2 : (desired[i] as 0 | 1)); // desired[i] is 0 or 1 here; the bounds exclude undefined
    if (m.server) {
      const ancestors: string[] = [];
      for (let a = p; a >= 0; a = (m.parent[a] ?? -1)) {
        const ancestorId = m.id(a);
        if (ancestorId !== undefined) ancestors.push(ancestorId);
      }
      paths.set(id, ancestors);
    }
  }
  for (const [id, kind] of prev.decisions) {
    if (m.idx.has(id) || !m.server) continue;
    const path = prev.paths.get(id) ?? NONE;
    if (path.some((ancestor) => touched[m.idx.get(ancestor) ?? -1])) continue;
    decisions.set(id, kind);
    paths.set(id, path);
  }
  // A flat rule holds at most one decision per row of data, like the row id index, so only a subtree rule has a cap.
  return !m.flat && decisions.size > MAX_HIDDEN_CHECKED_ROWS ? null : { all, decisions, paths };
}

function patchOf(s: CheckSource, m: Model, rule: Rule | null): CheckPatch {
  return rule ? rulePatch(s, m, rule) : null;
}

function rulePatch(s: CheckSource, m: Model, rule: Rule): NonNullable<CheckPatch> {
  const empty = !rule.all && rule.decisions.size === 0;
  const treeChecks = empty ? null : evaluate(m, rule, s.viewIndex, hiddenCheckedRowsActive(s), neutralOf(s, m, rule));
  return { treeChecks, selection: { ...s.selection, rows: rowsOf(treeChecks, s.viewIndex, m) } };
}

function rowsOf(checks: TreeChecks | null, view: readonly number[], m: Model): CompactSelection {
  if (!checks) return CompactSelection.empty();
  const inC = new Uint8Array(m.n);
  for (const i of checks.checked) inC[i] = 1;
  const rows: number[] = [];
  for (let v = 0; v < view.length; v++) if ((view[v] ?? -1) >= 0 && inC[(view[v] ?? -1)]) rows.push(v);
  return CompactSelection.fromArray(rows);
}

type Gesture = (m: Model, own: Int8Array, desired: Int8Array, touched: Uint8Array, forced: Uint8Array) => boolean | void;

/** A gesture of the user: a row that does not accept a check keeps the state it had, so only a host can check it. */
const byUser = (s: CheckSource, gesture: Gesture): Gesture => (m, own, desired, touched, forced) => {
  const all = gesture(m, own, desired, touched, forced);
  if (s.isRowSelectable) for (let i = 0; i < m.n; i++) if (desired[i] === 1 && own[i] !== 1 && m.id(i) !== undefined && !isDataRowSelectable(s, i)) desired[i] = own[i] ?? 0;
  return all;
};

/** The cap warning, once per grid and case: a gesture past the cap changes nothing, and a rebuild past it clears every check. */
function warnCap(s: Pick<CheckSource, "dataWrite">, cleared: boolean): void {
  if (process.env.NODE_ENV !== "production") warnerOf(s.dataWrite)(cleared ? "check cap cleared" : "check cap", cleared ? `checked rows are capped at ${MAX_HIDDEN_CHECKED_ROWS} check decisions, so every check is cleared` : `a check would pass ${MAX_HIDDEN_CHECKED_ROWS} check decisions, so the grid ignores it`);
}

/** The rule of a flat tree whose row channel was written without one (a seed, a sync, a view that turns into a tree): each checked row decides itself. */
function seeded(s: CheckSource): Rule | null {
  if (s.checkSubtree || s.selection.rows.length === 0) return null;
  const decisions = new Map<string, CheckDecision>();
  for (const [from, to] of s.selection.rows.runs()) {
    for (let v = from; v < to; v++) {
      const i = dataIndexOf(s.viewIndex, v);
      const row = i === undefined ? undefined : s.data[i];
      if (row !== undefined && i !== undefined) decisions.set(s.getRowId(row, i), 1);
    }
  }
  return { all: false, decisions, paths: new Map() };
}

/** Runs `gesture` on the own states of `base` (the current rule by default); a gesture that returns `true` sets `all` and clears every decision. */
function write(s: CheckSource, gesture: Gesture, base: Rule | null = s.treeChecks ?? seeded(s), cleared = false, m = modelOf(s.data, s.viewIndex, s.getRowId, !s.checkSubtree)): CheckPatch {
  if (!m) return undefined;
  const prev = base ?? EMPTY_RULE;
  const dec = decisionsOf(m, prev);
  const own = ownStates(m, prev, dec);
  const desired = own.slice();
  const touched = new Uint8Array(m.n);
  const forced = new Uint8Array(m.n);
  if (gesture(m, own, desired, touched, forced)) return patchOf(s, m, { all: true, decisions: new Map(), paths: new Map() });
  // A check the host made on an unselectable row stays a decision of its own, so the row keeps it under a parent.
  if (s.isRowSelectable) for (let i = 0; i < m.n; i++) if ((dec[i] ?? 0) >= 2 && desired[i] === 1 && !isDataRowSelectable(s, i)) forced[i] = 1;
  const rule = ruleOf(m, prev, dec, desired, touched, forced, prev.all);
  if (!rule) warnCap(s, cleared);
  // A flat gesture that leaves no row checked ends the rule, so the header reads unchecked; a carry keeps it for a later rename.
  return patchOf(s, m, rule && m.flat && !cleared && !desired.includes(1) ? EMPTY_RULE : rule);
}

const setSubtree = (m: Model, desired: Int8Array, touched: Uint8Array, row: number, checked: boolean, whole = !m.flat) =>
  (whole ? m.subtree : (r: number, visit: (i: number) => void) => visit(r))(row, (i) => {
    desired[i] = checked && m.inTree[i] ? 1 : 0;
    touched[i] = 1;
  });

const keptRoots = (m: Model, rows: Uint8Array) => m.order.filter((i) => rows[i] && (m.parent[i] ?? -1) < 0);

/** The click rule on the data row `row`: it and its descendants take `checked`; filter-hidden descendants stay unchecked. */
function click(s: CheckSource, row: number, checked: boolean, reset = false): CheckPatch {
  return write(s, byUser(s, (m, _own, desired, touched) => {
    if (reset) desired.fill(0);
    if (m.inTree[row]) setSubtree(m, desired, touched, row, checked);
  }), reset ? null : undefined);
}

/** The range rule over the view rows `from` to `to` on `base`: each row takes `checked` with its subtree, and the shown descendants past the range take the opposite. */
function range(s: CheckSource, from: number, to: number, checked: boolean, base: Rule | null): CheckPatch {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return write(s, byUser(s, (m, _own, desired, touched) => {
    const inRange = new Uint8Array(m.n);
    for (let v = lo; v <= hi; v++) {
      const row = dataIndexOf(s.viewIndex, v);
      if (row === undefined) continue;
      inRange[row] = 1;
      setSubtree(m, desired, touched, row, checked);
    }
    for (let v = m.flat ? s.viewIndex.length : hi + 1; v < s.viewIndex.length; v++) {
      const row = dataIndexOf(s.viewIndex, v) ?? -1;
      let a = row < 0 ? -1 : (m.parent[row] ?? -1);
      while (a >= 0 && !inRange[a]) a = (m.parent[a] ?? -1);
      if (a < 0) break;
      setSubtree(m, desired, touched, row, !checked);
    }
  }), base);
}

/** The header box check; `wholeResult` sets `all` instead of checking each kept root. */
function checkKept(s: CheckSource, wholeResult: boolean, everyPage = false): CheckPatch {
  return write(s, byUser(s, (m, _own, desired, touched) => {
    if (wholeResult && !s.isRowSelectable) return true;
    for (const root of keptRoots(m, everyPage || wholeResult ? m.inTree : m.kept)) setSubtree(m, desired, touched, root, true, true);
    return false;
  }));
}

/** Every kept row becomes unchecked; the rows outside the kept rows keep their own state, and the `remembered` rows of the state before a write stay checked. */
const dropShown = (s: CheckSource, remembered: readonly string[] = NONE): CheckPatch =>
  write(s, (m, _own, desired, touched) => {
    for (const id of remembered) {
      const i = m.idx.get(id);
      if (i !== undefined) desired[i] = 1;
    }
    for (let i = 0; i < m.n; i++) {
      if (!m.kept[i]) continue;
      desired[i] = 0;
      touched[i] = 1;
    }
  });

/** The minimal rule that checks exactly the loaded rows `ids`; `undefined` keeps the rule when `ids` equal the checked set. */
function fromIds(s: CheckSource, ids: ReadonlySet<string>): CheckPatch {
  const current = s.treeChecks?.checkedIds ?? NONE;
  if (current.length === ids.size && current.every((id) => ids.has(id))) return { treeChecks: s.treeChecks, selection: s.selection };
  return write(s, (m, _own, desired, touched, forced) => {
    desired.fill(0);
    for (const root of keptRoots(m, m.inTree)) setSubtree(m, desired, touched, root, false, true);
    for (const id of ids) {
      const i = m.idx.get(id);
      if (i === undefined) continue;
      desired[i] = 1;
      if (s.isRowSelectable && !isDataRowSelectable(s, i)) forced[i] = 1;
    }
  }, null);
}

/** Ends `all` and turns every check of a held row into an exact decision, so a spec change widens nothing. */
function freeze(s: CheckSource): CheckPatch {
  const rule = s.treeChecks;
  const m = rule && modelOf(s.data, s.viewIndex, s.getRowId, !s.checkSubtree);
  if (!m) return undefined;
  const own = ownStates(m, rule, decisionsOf(m, rule));
  const decisions = new Map<string, CheckDecision>();
  const paths = new Map(rule.paths);
  for (const [id, kind] of rule.decisions) decisions.set(id, kind === 0 ? 0 : 2);
  for (let i = 0; i < m.n; i++) {
    const id = m.id(i);
    if (id !== undefined && own[i]) decisions.set(id, 2);
  }
  if (m.flat || decisions.size <= MAX_HIDDEN_CHECKED_ROWS) return patchOf(s, m, { all: false, decisions, paths });
  warnCap(s, true);
  return patchOf(s, m, EMPTY_RULE);
}

/**
 * The rule carried into a rebuilt view: a client data swap drops the decisions of rows that are gone, and where the grid
 * remembers no hidden rows a checked row that left the kept rows loses its check. A rule past the cap clears every check.
 */
function carry(s: CheckSource, next: Pick<CheckSource, "data" | "viewIndex" | "getRowId">): NonNullable<CheckPatch> | undefined {
  const rule = s.treeChecks ?? seeded(s);
  const m = rule && modelOf(next.data, next.viewIndex, next.getRowId, !s.checkSubtree);
  if (!m) return undefined;
  let carried: Rule = rule;
  if (!m.server && next.data !== s.data) {
    const decisions = new Map([...rule.decisions].filter(([id]) => m.idx.has(id)));
    if (decisions.size !== rule.decisions.size) carried = { ...rule, decisions };
  }
  const target = { ...s, ...next, treeChecks: carried as TreeChecks }; // carried is the rule's own tree-check state
  if (!m.server && !hiddenCheckedRowsActive(s)) {
    const patch = write(target, (model, own, desired) => {
      for (let i = 0; i < model.n; i++) if (own[i] && !model.kept[i]) desired[i] = 0;
    }, carried, true, m);
    return patch === null ? rulePatch(target, m, EMPTY_RULE) : patch;
  }
  return rulePatch(target, m, carried);
}

/** The checked rows as a value for a bulk action: ids in tree order on the client, the rule itself on a server tree. */
function selectedRows(s: Pick<CheckSource, "data" | "viewIndex" | "getRowId" | "treeChecks" | "sortState" | "filterState" | "filterJoin" | "searchText">): DataGridSelectedRows | undefined {
  const checks = s.treeChecks;
  // A client read builds no model: without a rule it reads the row channel.
  if (!isServer(s)) {
    if (!checks || !treeBuildOf(fullViewOf(s.viewIndex))) return undefined;
    const ids = [...checks.checkedIds, ...checks.remembered];
    return { mode: "ids", ids, excludedIds: [], count: ids.length };
  }
  const lists: [string[], string[], string[]] = [[], [], []];
  for (const [id, kind] of checks?.decisions ?? []) lists[kind === 0 ? 1 : kind === 1 ? 0 : 2].push(id);
  return { mode: "tree", all: checks?.all ?? false, checkedIds: lists[0], uncheckedIds: lists[1], exactIds: lists[2], mixedIds: checks?.mixedIds ?? [], count: checks ? checks.count : 0, spec: serverSpecOf(s) };
}

/** A row number click: a plain click checks only `index` with its subtree, Ctrl toggles it, Shift checks the range from `from`. */
function rowClick(s: CheckSource, index: number, additive: boolean | undefined, from: number | undefined): CheckPatch {
  const row = dataIndexOf(s.viewIndex, index);
  if (row === undefined) return undefined;
  if (from !== undefined) return range(s, from, index, true, null);
  return click(s, row, additive ? !s.selection.rows.hasIndex(index) : true, !additive);
}

/** The header box check: a server tree checks the whole result only while it holds unloaded rows, a client tree only without a filter and a page. */
const headerCheck = (s: CheckSource): CheckPatch => checkKept(s, isServer(s) ? viewHoldsUnloadedRows(s) : !paged(s) && !hasActiveFilters(s.filterState) && !clientSearchNarrows(s));

/** `selectAllMatching` on a tree: a refusal, `"header"` when the kept rows are the whole result, else the patch that checks it. */
function allMatching(s: CheckSource & Pick<DataGridStoreState, "sortMode" | "filterMode">, total: number | null | undefined): CheckPatch | "header" | { ok: false; reason: "needs-total-row-count" | "needs-across-filters" | "disabled" } {
  const server = isServer(s);
  if (s.isRowSelectable && server) return { ok: false, reason: "disabled" };
  const loaded = s.viewIndex.filter((row) => row >= 0 && s.data[row] !== undefined).length;
  if (!(server ? (typeof total === "number" ? total > loaded : viewHoldsUnloadedRows(s)) : paged(s))) {
    return !server && (s.sortMode === "server" || s.filterMode === "server") ? { ok: false, reason: "needs-total-row-count" } : "header";
  }
  if (!hiddenCheckedRowsActive(s)) return { ok: false, reason: "needs-across-filters" };
  return server || (!hasActiveFilters(s.filterState) && !clientSearchNarrows(s)) ? checkKept(s, true) : checkKept(s, false, true);
}

/** `checks` with the row ids of `renamed` renamed in its decisions and their ancestor paths. */
function rename(checks: TreeChecks, renamed: readonly { oldId: string; newId: string }[]): TreeChecks {
  const to = new Map(renamed.map(({ oldId, newId }) => [oldId, newId]));
  const name = (id: string) => to.get(id) ?? id;
  return { ...checks, decisions: new Map([...checks.decisions].map(([id, kind]) => [name(id), kind])), paths: new Map([...checks.paths].map(([id, path]) => [name(id), path.map(name)])) };
}

/** The rule evaluated again for the current view, after a write that changed row ids. */
function refresh(s: CheckSource): CheckPatch {
  const m = s.treeChecks && modelOf(s.data, s.viewIndex, s.getRowId, !s.checkSubtree);
  return m ? patchOf(s, m, s.treeChecks) : undefined;
}

const checkTotal = (checks: TreeChecks | null) => (checks ? (checks.count ?? checks.checked.length) : 0);

/** The announcement for a new check rule: the checked total, approximate while a checked server tree row has unloaded descendants; nothing when the total stays equal. */
function announce(s: Pick<DataGridStoreState, "treeChecks" | "liveAnnouncement">, checks: TreeChecks | null): Pick<DataGridStoreState, "liveAnnouncement"> | Record<string, never> {
  const after = checkTotal(checks);
  return after === checkTotal(s.treeChecks) ? {} : { liveAnnouncement: nextAnnouncement(s.liveAnnouncement, "rowsChecked", after, checks?.count === null) };
}

/** `patch` with the rule carried when it moves the rows, or reset by a cell gesture under until-click; `undefined` keeps `patch`. */
function keep(s: DataGridStoreState, patch: Partial<DataGridStoreState>): Partial<DataGridStoreState> | undefined {
  const next = { ...s, ...patch };
  const carried = next.data !== s.data || next.viewIndex !== s.viewIndex ? carry(s, next) : undefined;
  if (carried) return { ...patch, treeChecks: carried.treeChecks, selection: { ...next.selection, rows: carried.selection.rows } };
  // Under until-click a cell or column gesture (a range or a column) clears the checks; the row channel alone cannot show it while only collapsed rows are checked.
  const picked = patch.selection;
  return picked && picked !== s.selection && picked.rows.length === 0 && (picked.current !== null || picked.columns.length > 0) && !keepsCheckedRows(s) ? { ...patch, treeChecks: null } : undefined;
}

/** Whether the tree is a server tree, which holds only the rows the server sent. */
const isServer = (s: Pick<CheckSource, "viewIndex">) => serverTreeBuildOf(fullViewOf(s.viewIndex)) !== undefined;

/** Whether the client tree spreads over more pages than the shown one. */
const paged = (s: Pick<CheckSource, "viewIndex">) => fullViewOf(s.viewIndex) !== s.viewIndex;

/** The rule a range gesture starts from: the current rule, or the rule of the checks written without one. */
const base = (s: CheckSource): Rule => s.treeChecks ?? seeded(s) ?? EMPTY_RULE;

/** The check rule of a tree: under `checkSubtree` a checked parent covers its descendants, else each check covers its own row; both hold under a closed parent. */
export const treeChecks = { base, click, range, rowClick, rename, refresh, announce, keep, headerCheck, allMatching, dropShown, fromIds, freeze, carry, selectedRows };

/** The check rule on every client tree, and on a server tree only under `checkSubtree`. */
export const treeChecksFor = (s: Pick<DataGridStoreState, "checkSubtree"> & { viewIndex: readonly number[] }) => (s.checkSubtree || !isServer(s) ? treeChecks : undefined);
