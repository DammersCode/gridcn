import { serverSpecOf } from "../server-spec";
import { CompactSelection } from "../selection/compact-selection";
import type { CheckDecision, TreeChecks } from "./checked-rows";
import { fullViewOf, pageStartOf } from "./compute";
import { hiddenCheckedRowsActive, keepsCheckedRows, MAX_HIDDEN_CHECKED_ROWS } from "./hidden-checked-rows";
import { nextAnnouncement } from "./announcements";
import { viewHoldsUnloadedRows } from "./check-actions";
import type { DataGridSelectedRows } from "./selected-rows";
import { serverTreeBuildOf } from "./server-tree-view";
import { treeBuildOf, treeLeavesOf } from "./tree-view-dispatch";
import type { DataGridStoreState } from "./types";
import { dataIndexOf } from "./view-rows";
import { warnerOf } from "./group-view";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

type Rule = Pick<TreeChecks, "all" | "decisions" | "paths">;

export type CheckSource = { viewIndex: readonly number[] } & Pick<
  DataGridStoreState,
  "data" | "getRowId" | "treeChecks" | "selection" | "dataWrite" | "checkedRowsLifetime" | "sortMode" | "filterMode" | "totalRowCount" | "filterState" | "filterJoin" | "sortState" | "searchText"
>;

/** A store patch, `null` when the rule would pass the decision cap, `undefined` when the view is no tree. */
export type CheckPatch = Pick<DataGridStoreState, "treeChecks" | "selection"> | null | undefined;

const EMPTY_RULE: Rule = { all: false, decisions: new Map(), paths: new Map() };

// an index inside the model arrays always holds a value
const slot = <T>(array: ArrayLike<T>, index: number): T => array[index]!;
const NONE: readonly never[] = [];

type Model = {
  n: number;
  parent: Int32Array;
  id: (i: number) => string | undefined;
  idx: ReadonlyMap<string, number>;
  /** Every row the tree keeps, each parent before its descendants. */
  order: readonly number[];
  inT: Uint8Array;
  inK: Uint8Array;
  /** Calls `visit` for `row` and each of its descendants. */
  subtree: (row: number, visit: (i: number) => void) => void;
  server: { expandable: Uint8Array; expanded: Uint8Array } | null;
};

function modelOf(data: readonly unknown[], view: readonly number[], getRowId: (row: unknown, index: number) => string): Model | undefined {
  const full = fullViewOf(view);
  const build = treeBuildOf(full);
  const n = data.length;
  const inK = new Uint8Array(n);
  const inT = new Uint8Array(n);
  if (build) {
    const order = treeLeavesOf(full)!;
    for (const i of order) inT[i] = 1;
    let from = 0;
    let to = order.length;
    if (full !== view && view.length > 0) {
      // A page holds whole root subtrees, so its kept rows run from its first row to the first row of the next page.
      from = order.indexOf(slot(view, 0));
      const next = full[pageStartOf(view) + view.length];
      to = next === undefined ? order.length : order.indexOf(next);
    } else if (full !== view) to = 0;
    for (let k = from; k < to; k++) inK[slot(order, k)] = 1;
    const { childStart, childList } = build.index;
    const subtree = (row: number, visit: (i: number) => void) => {
      const stack = [row];
      while (stack.length > 0) {
        const i = stack.pop()!;
        visit(i);
        for (let c = slot(childStart, i); c < slot(childStart, i + 1); c++) stack.push(slot(childList, c));
      }
    };
    return { n, parent: build.parentIndex, id: build.rowId, idx: build.idToIndex, order, inT, inK, subtree, server: null };
  }
  const built = serverTreeBuildOf(full);
  if (!built) return undefined;
  const { layout } = built;
  inK.fill(1);
  inT.fill(1);
  const subtree = (row: number, visit: (i: number) => void) => {
    visit(row);
    for (let i = row + 1; i < n && slot(layout.level, i) > slot(layout.level, row); i++) visit(i);
  };
  return { n, parent: layout.parentViewRow, id: (i) => (data[i] === undefined ? undefined : getRowId(data[i], i)), idx: built.idToIndex, order: full, inT, inK, subtree, server: layout };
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

function ownStates(m: Model, rule: Rule, dec: Int8Array): Uint8Array {
  const own = new Int8Array(m.n).fill(-1);
  const chain: number[] = [];
  for (let start = 0; start < m.n; start++) {
    for (let i = start; i >= 0 && slot(own, i) < 0; i = slot(m.parent, i)) chain.push(i);
    while (chain.length > 0) {
      const i = chain.pop()!;
      const p = slot(m.parent, i);
      own[i] = dec[i] ? (dec[i] === 1 ? 0 : 1) : p < 0 ? (rule.all ? 1 : 0) : dec[p] === 3 ? 0 : slot(own, p);
    }
  }
  return own as unknown as Uint8Array;
}

function decidedOf(rule: Rule): boolean {
  for (const kind of rule.decisions.values()) if (kind) return true;
  return false;
}

function evaluate(m: Model, rule: Rule, view: readonly number[], remembers: boolean): TreeChecks {
  const dec = decisionsOf(m, rule);
  const own = ownStates(m, rule, dec);
  const agg = new Uint8Array(m.n);
  for (const i of m.order) if (m.inK[i]) agg[i] = own[i] ? 1 : 2;
  const remembered: string[] = [];
  for (const [id, kind] of rule.decisions) {
    if (m.idx.has(id)) continue;
    const held = rule.paths.get(id)?.map((ancestor) => m.idx.get(ancestor)).find((i) => i !== undefined);
    if (held !== undefined) agg[held] = slot(agg, held) | (kind === 0 ? 2 : 1);
    else if (kind !== 0 && m.server) remembered.push(id);
  }
  for (let k = m.order.length - 1; k >= 0; k--) {
    const i = slot(m.order, k);
    const p = slot(m.parent, i);
    if (m.inK[i] && p >= 0) agg[p] = slot(agg, p) | slot(agg, i);
  }
  const checked: number[] = [];
  const checkedIds: string[] = [];
  const mixedIds: string[] = [];
  let allKept = true;
  let unloaded = false;
  for (const i of m.order) {
    if (!m.inK[i]) continue;
    const id = m.id(i);
    if (agg[i] !== 1) allKept = false;
    if (id === undefined) unloaded ||= own[i] === 1;
    else if (agg[i] === 1) {
      checked.push(i);
      checkedIds.push(id);
      if (m.server?.expandable[i] && !m.server.expanded[i]) unloaded = true;
    } else if (agg[i] === 3 && own[i] && m.server) mixedIds.push(id);
  }
  if (remembers && !m.server) for (let i = 0; i < m.n; i++) if (own[i] && !m.inK[i]) remembered.push(m.id(i)!);
  const mixed: number[] = [];
  for (let v = 0; v < view.length; v++) if (agg[slot(view, v)] === 3) mixed.push(v);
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

/** The minimal rule whose own states are `desired`; rows in `touched` lose an exact decision, and a server decision below one of them goes. */
function ruleOf(m: Model, prev: Rule, dec: Int8Array, desired: Uint8Array, touched: Uint8Array, all: boolean): Rule | null {
  const decisions = new Map<string, CheckDecision>();
  const paths = new Map<string, readonly string[]>();
  const exact = (i: number) => dec[i] === 3 && !touched[i] && desired[i] === 1;
  for (let i = 0; i < m.n; i++) {
    const p = slot(m.parent, i);
    const inherited = p < 0 ? (all ? 1 : 0) : exact(p) ? 0 : slot(desired, p);
    const id = m.id(i);
    if (id === undefined) {
      desired[i] = inherited;
      continue;
    }
    if (!exact(i) && desired[i] === inherited) continue;
    decisions.set(id, exact(i) ? 2 : (desired[i] as 0 | 1));
    if (m.server) {
      const ancestors: string[] = [];
      for (let a = p; a >= 0; a = slot(m.parent, a)) {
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
  return decisions.size > MAX_HIDDEN_CHECKED_ROWS ? null : { all, decisions, paths };
}

const remembersOf = (s: CheckSource) => hiddenCheckedRowsActive(s);

function patchOf(s: CheckSource, m: Model, rule: Rule | null): CheckPatch {
  if (!rule) return null;
  const empty = !rule.all && rule.decisions.size === 0;
  const treeChecks = empty ? null : evaluate(m, rule, s.viewIndex, remembersOf(s));
  return { treeChecks, selection: { ...s.selection, rows: rowsOf(treeChecks, s.viewIndex, m) } };
}

function rowsOf(checks: TreeChecks | null, view: readonly number[], m: Model): CompactSelection {
  if (!checks) return CompactSelection.empty();
  const inC = new Uint8Array(m.n);
  for (const i of checks.checked) inC[i] = 1;
  const rows: number[] = [];
  for (let v = 0; v < view.length; v++) if (slot(view, v) >= 0 && inC[slot(view, v)]) rows.push(v);
  return CompactSelection.fromArray(rows);
}

type Gesture = (m: Model, own: Uint8Array, desired: Uint8Array, touched: Uint8Array) => boolean | void;

/** The cap warning, once per grid and case: a gesture past the cap changes nothing, and a rebuild past it clears every check. */
function warnCap(s: Pick<CheckSource, "dataWrite">, cleared: boolean): void {
  if (process.env.NODE_ENV !== "production") warnerOf(s.dataWrite)(cleared ? "check cap cleared" : "check cap", cleared ? `checked rows are capped at ${MAX_HIDDEN_CHECKED_ROWS} check decisions, so every check is cleared` : `a check would pass ${MAX_HIDDEN_CHECKED_ROWS} check decisions, so the grid ignores it`);
}

/** Runs `gesture` on the own states of `base` (the current rule by default); a gesture that returns `true` sets `all` and clears every decision. */
function write(s: CheckSource, gesture: Gesture, base: Rule | null = s.treeChecks, cleared = false): CheckPatch {
  const m = modelOf(s.data, s.viewIndex, s.getRowId);
  if (!m) return undefined;
  const prev = base ?? EMPTY_RULE;
  const dec = decisionsOf(m, prev);
  const own = ownStates(m, prev, dec);
  const desired = own.slice();
  const touched = new Uint8Array(m.n);
  if (gesture(m, own, desired, touched)) return patchOf(s, m, { all: true, decisions: new Map(), paths: new Map() });
  const rule = ruleOf(m, prev, dec, desired, touched, prev.all);
  if (!rule) warnCap(s, cleared);
  return patchOf(s, m, rule);
}

const setSubtree = (m: Model, desired: Uint8Array, touched: Uint8Array, row: number, checked: boolean) =>
  m.subtree(row, (i) => {
    desired[i] = checked && m.inT[i] ? 1 : 0;
    touched[i] = 1;
  });

const keptRoots = (m: Model, inK: Uint8Array) => m.order.filter((i) => inK[i] && slot(m.parent, i) < 0);

/** The click rule on the data row `row`: it and its descendants take `checked`; filter-hidden descendants stay unchecked. */
function click(s: CheckSource, row: number, checked: boolean, reset = false): CheckPatch {
  return write(s, (m, _own, desired, touched) => {
    if (reset) desired.fill(0);
    if (m.inT[row]) setSubtree(m, desired, touched, row, checked);
  }, reset ? null : s.treeChecks);
}

/** The range rule over the view rows `from` to `to` on `base`: each row takes `checked` with its subtree, and the shown descendants past the range take the opposite. */
function range(s: CheckSource, from: number, to: number, checked: boolean, base: Rule | null): CheckPatch {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return write(s, (m, _own, desired, touched) => {
    const inRange = new Uint8Array(m.n);
    for (let v = lo; v <= hi; v++) {
      const row = dataIndexOf(s.viewIndex, v);
      if (row === undefined) continue;
      inRange[row] = 1;
      setSubtree(m, desired, touched, row, checked);
    }
    for (let v = hi + 1; v < s.viewIndex.length; v++) {
      const row = dataIndexOf(s.viewIndex, v) ?? -1;
      let a = row < 0 ? -1 : slot(m.parent, row);
      while (a >= 0 && !inRange[a]) a = slot(m.parent, a);
      if (a < 0) break;
      setSubtree(m, desired, touched, row, !checked);
    }
  }, base);
}

/** The header box check; `wholeResult` sets `all` instead of checking each kept root. */
function checkKept(s: CheckSource, wholeResult: boolean, everyPage = false): CheckPatch {
  return write(s, (m, _own, desired, touched) => {
    if (wholeResult) return true;
    for (const root of keptRoots(m, everyPage ? m.inT : m.inK)) setSubtree(m, desired, touched, root, true);
    return false;
  });
}

/** Every kept row becomes unchecked; the rows outside the kept rows keep their own state, and the `remembered` rows of the state before a write stay checked. */
const dropShown = (s: CheckSource, remembered: readonly string[] = NONE): CheckPatch =>
  write(s, (m, _own, desired, touched) => {
    for (const id of remembered) {
      const i = m.idx.get(id);
      if (i !== undefined) desired[i] = 1;
    }
    for (let i = 0; i < m.n; i++) {
      if (!m.inK[i]) continue;
      desired[i] = 0;
      touched[i] = 1;
    }
  });

/** The minimal rule that checks exactly the loaded rows `ids`; `undefined` keeps the rule when `ids` equal the checked set. */
function fromIds(s: CheckSource, ids: ReadonlySet<string>): CheckPatch {
  const current = s.treeChecks?.checkedIds ?? NONE;
  if (current.length === ids.size && current.every((id) => ids.has(id))) return { treeChecks: s.treeChecks, selection: s.selection };
  return write(s, (m, _own, desired, touched) => {
    desired.fill(0);
    for (const root of keptRoots(m, m.inT)) setSubtree(m, desired, touched, root, false);
    for (const id of ids) {
      const i = m.idx.get(id);
      if (i !== undefined) desired[i] = 1;
    }
  }, null);
}

/** Ends `all` and turns every check of a held row into an exact decision, so a spec change widens nothing. */
function freeze(s: CheckSource): CheckPatch {
  const rule = s.treeChecks;
  const m = rule && modelOf(s.data, s.viewIndex, s.getRowId);
  if (!m) return undefined;
  const own = ownStates(m, rule, decisionsOf(m, rule));
  const decisions = new Map<string, CheckDecision>();
  const paths = new Map(rule.paths);
  for (const [id, kind] of rule.decisions) decisions.set(id, kind === 0 ? 0 : 2);
  for (let i = 0; i < m.n; i++) {
    const id = m.id(i);
    if (id !== undefined && own[i]) decisions.set(id, 2);
  }
  if (decisions.size <= MAX_HIDDEN_CHECKED_ROWS) return patchOf(s, m, { all: false, decisions, paths });
  warnCap(s, true);
  return patchOf(s, m, EMPTY_RULE);
}

/**
 * The rule carried into a rebuilt view: a client data swap drops the decisions of rows that are gone, and where the grid
 * remembers no hidden rows a checked row that left the kept rows loses its check. A rule past the cap clears every check.
 */
function carry(s: CheckSource, next: Pick<CheckSource, "data" | "viewIndex" | "getRowId">): NonNullable<CheckPatch> | undefined {
  const rule = s.treeChecks;
  const m = rule && modelOf(next.data, next.viewIndex, next.getRowId);
  if (!m) return undefined;
  let carried: Rule = rule;
  if (!m.server && next.data !== s.data) {
    const decisions = new Map([...rule.decisions].filter(([id]) => m.idx.has(id)));
    if (decisions.size !== rule.decisions.size) carried = { ...rule, decisions };
  }
  const target = { ...s, ...next, treeChecks: carried as TreeChecks };
  if (!m.server && !remembersOf(s)) {
    const patch = write(target, (model, own, desired) => {
      for (let i = 0; i < model.n; i++) if (own[i] && !model.inK[i]) desired[i] = 0;
    }, carried, true);
    return patch === null ? patchOf(target, m, EMPTY_RULE)! : patch!;
  }
  return patchOf(target, m, carried)!;
}

/** The checked rows as a value for a bulk action: ids in tree order on the client, the rule itself on a server tree. */
function selectedRows(s: Pick<CheckSource, "data" | "viewIndex" | "getRowId" | "treeChecks" | "sortState" | "filterState" | "filterJoin" | "searchText">): DataGridSelectedRows | undefined {
  const m = modelOf(s.data, s.viewIndex, s.getRowId);
  if (!m) return undefined;
  const checks = s.treeChecks;
  if (!m.server) {
    const ids = checks ? [...checks.checkedIds, ...checks.remembered] : [];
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
const headerCheck = (s: CheckSource): CheckPatch => checkKept(s, isServer(s) ? viewHoldsUnloadedRows(s) : !paged(s) && s.filterState.length === 0);

/** `selectAllMatching` on a tree: a refusal, `"header"` when the kept rows are the whole result, else the patch that checks it. */
function allMatching(s: CheckSource & Pick<DataGridStoreState, "sortMode" | "filterMode">, total: number | null | undefined): CheckPatch | "header" | { ok: false; reason: "needs-total-row-count" | "needs-across-filters" } {
  const server = isServer(s);
  const loaded = s.viewIndex.filter((row) => row >= 0 && s.data[row] !== undefined).length;
  if (!(server ? (typeof total === "number" ? total > loaded : viewHoldsUnloadedRows(s)) : paged(s))) {
    return !server && (s.sortMode === "server" || s.filterMode === "server") ? { ok: false, reason: "needs-total-row-count" } : "header";
  }
  if (!remembersOf(s)) return { ok: false, reason: "needs-across-filters" };
  return server || s.filterState.length === 0 ? checkKept(s, true) : checkKept(s, false, true);
}

/** `checks` with the row ids of `renamed` renamed in its decisions and their ancestor paths. */
function rename(checks: TreeChecks, renamed: readonly { oldId: string; newId: string }[]): TreeChecks {
  const to = new Map(renamed.map(({ oldId, newId }) => [oldId, newId]));
  const name = (id: string) => to.get(id) ?? id;
  return { ...checks, decisions: new Map([...checks.decisions].map(([id, kind]) => [name(id), kind])), paths: new Map([...checks.paths].map(([id, path]) => [name(id), path.map(name)])) };
}

/** The rule evaluated again for the current view, after a write that changed row ids. */
function refresh(s: CheckSource): CheckPatch {
  const m = s.treeChecks && modelOf(s.data, s.viewIndex, s.getRowId);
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
const isServer = (s: Pick<CheckSource, "data" | "viewIndex">) => serverTreeBuildOf(fullViewOf(s.viewIndex)) !== undefined;

/** Whether the client tree spreads over more pages than the shown one. */
const paged = (s: Pick<CheckSource, "viewIndex">) => fullViewOf(s.viewIndex) !== s.viewIndex;

/** The check rule of `checkSubtree`: a checked parent covers its descendants, also under a closed parent. */
export const treeChecks = { click, range, rowClick, rename, refresh, announce, keep, headerCheck, allMatching, dropShown, fromIds, freeze, carry, selectedRows };
