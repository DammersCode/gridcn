import type { ExpandedRule, ExpandedState, PivotSpec } from "../group-types";
import { warnDev } from "../is-dev";
import { isPromise } from "./async-gate";
import { plainSeed } from "./function-seed";
import { NO_GROUPS, RULE, normalizeExpanded, recordingRule, normalizeGroupBy, sameExpanded, sameGroupBy } from "./group-state";
import { reportCallbackErrorOnce } from "./write-ack";
import type { AnyColumnDef, DataGridStoreState, InternalSyncProps } from "./types";

// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const MAX_ECHOES = 32;

export const EXPANDED_CUT_MESSAGE = "expanded holds more than 10,000 group ids, so the grid keeps the first 10,000";

/** What the sync pass remembers about the controlled group props: the last prop seen, and the values the grid emitted that no prop has confirmed yet. */
export type GroupSyncMemory = {
  groupByProp: readonly string[] | undefined;
  expandedProp: ExpandedState | undefined;
  groupByEcho: (readonly string[])[];
  expandedEcho: ExpandedState[];
  pivotProp: PivotSpec | undefined;
  pivotEcho: PivotSpec[];
  /** The `isExpandedByDefault` of the latest sync. */
  rule: ExpandedRule | undefined;
};

export function initGroupMemory(init: Pick<InternalSyncProps, "groupBy" | "expanded" | "pivot" | "isExpandedByDefault">): GroupSyncMemory {
  // consumer props are stored row-erased at the row-generic boundary
  return { groupByProp: init.groupBy, expandedProp: init.expanded, groupByEcho: [], expandedEcho: [], pivotProp: init.pivot, pivotEcho: [], rule: init.isExpandedByDefault as ExpandedRule | undefined };
}

/**
 * One rule function for the life of a grid or hook: it calls the rule that `read` returns, and only `true` opens. A throw goes to
 * `reportError` once per `scope`, and a promise keeps the row closed and calls `warn` once. The answers of the last layout stay for `laidRuleOf`.
 */
export function isolatedExpandedRule(read: () => ExpandedRule | undefined, scope: object, warn: (message: string) => void): ExpandedRule {
  let warned = false;
  return recordingRule((ctx) => {
    const rule = read();
    if (!rule) return false;
    try {
      const open = rule(ctx) as unknown; // the consumer's rule may return anything; it is checked at runtime
      if (process.env.NODE_ENV !== "production" && !warned && isPromise(open)) {
        warned = true;
        warn("isExpandedByDefault returned a promise, so the row stays closed. Return true or false directly.");
      }
      return open === true;
    } catch (error) {
      reportCallbackErrorOnce(scope, "isExpandedByDefault", "isExpandedByDefault threw, so the row stays closed:", error);
      return false;
    }
  });
}

/** The rule function of a grid: it calls the `isExpandedByDefault` of the latest sync. */
export const createExpandedRule = (memory: GroupSyncMemory, scope: object): ExpandedRule => isolatedExpandedRule(() => memory.rule, scope, warnDev);

/** The group columns the grid asked for: under a controlled server layout the ones a gesture emitted, until the `groupBy` prop changes; else `groupBy`. */
export function requestedGroupByOf(s: Pick<DataGridStoreState, "groupBy" | "requestedGroupBy">): readonly string[] {
  return s.requestedGroupBy ?? s.groupBy;
}

/** The pivot column of an untrusted spec: its first id when that is a string, else none. */
export function normalizePivot(spec: PivotSpec | undefined, warn?: (key: string, message: string) => void): readonly string[] {
  const id: unknown = Array.isArray(spec?.columnIds) ? spec.columnIds[0] : undefined;
  if (process.env.NODE_ENV !== "production" && warn && Array.isArray(spec?.columnIds) && spec.columnIds.length > 1) warn("pivot ids", "pivot reads only the first column id of columnIds: pass one id");
  return typeof id === "string" ? [id] : NO_GROUPS;
}

/** The pivot column after a sync, with the echo and equality rules of {@link syncGroupState}. */
export function syncPivotState(current: readonly string[], prop: PivotSpec | undefined, memory: GroupSyncMemory, warn?: (key: string, message: string) => void): readonly string[] {
  const next = syncControlled(current, prop, memory.pivotProp, memory.pivotEcho, (given) => normalizePivot(given, warn), sameGroupBy);
  memory.pivotProp = prop;
  return next;
}

/** The value after a sync of the controlled `prop`: its echo (and every older echo) leaves `echoes` and changes nothing, an unchanged prop changes nothing, and a new prop applies when its normalized form differs from `current`. */
function syncControlled<P, V>(current: V, prop: P | undefined, previous: P | undefined, echoes: P[], normalize: (prop: P) => V, same: (a: V, b: V) => boolean): V {
  if (prop === undefined) echoes.length = 0;
  else if (prop !== previous) {
    const echoed = echoes.indexOf(prop);
    if (echoed !== -1) echoes.splice(0, echoed + 1);
    else {
      echoes.length = 0;
      const next = normalize(prop);
      if (!same(next, current)) return next;
    }
  }
  return current;
}

/** Records a value the grid emitted so its echo from the controlled prop changes nothing; the oldest of more than `cap` values goes. */
export function rememberEmitted<T>(queue: T[], value: T, cap = MAX_ECHOES): void {
  queue.push(value);
  if (queue.length > cap) queue.shift();
}

/** The first group columns: the prop, else the seed, normalized. */
export function initialGroupBy(init: Pick<InternalSyncProps, "groupBy" | "defaultGroupBy">, columns: readonly AnyColumnDef[], warn?: (key: string, message: string) => void): readonly string[] {
  const seed = typeof init.defaultGroupBy === "function" ? undefined : init.defaultGroupBy;
  return normalizeGroupBy(init.groupBy ?? seed, columns, warn);
}

export function initialExpanded(init: Pick<InternalSyncProps, "expanded" | "defaultExpanded" | "isExpandedByDefault">, onCut: () => void, onBadDepth?: (depth: unknown) => void): ExpandedState {
  const seed = init.expanded ?? plainSeed(init.defaultExpanded);
  return seed === undefined && init.isExpandedByDefault ? RULE : normalizeExpanded(seed, onCut, onBadDepth);
}

/**
 * The group columns and the open groups after a sync. A controlled prop applies when it is a new value that no emitted
 * value explains; the echo of an emitted value, and a prop equal in content, change nothing. A prop that did not change
 * since the last sync never overrides a gesture. Equal values keep the identity of the current ones.
 */
export function syncGroupState(
  s: Pick<DataGridStoreState, "groupBy" | "expanded" | "requestedGroupBy">,
  props: Pick<InternalSyncProps, "groupBy" | "expanded">,
  columns: readonly AnyColumnDef[],
  memory: GroupSyncMemory,
  onCut: () => void,
  warn?: (key: string, message: string) => void,
  onBadDepth?: (depth: unknown) => void,
): GroupSyncInputsResult {
  const requestedGroupBy = props.groupBy !== undefined && props.groupBy !== memory.groupByProp ? null : s.requestedGroupBy;
  let groupBy = syncControlled(s.groupBy, props.groupBy, memory.groupByProp, memory.groupByEcho, (given) => normalizeGroupBy(given, columns, warn), sameGroupBy);
  memory.groupByProp = props.groupBy;
  const kept = normalizeGroupBy(groupBy, columns);
  if (!sameGroupBy(kept, groupBy)) groupBy = kept;

  const expanded = syncControlled(s.expanded, props.expanded, memory.expandedProp, memory.expandedEcho, (given) => normalizeExpanded(given, onCut, onBadDepth), sameExpanded);
  memory.expandedProp = props.expanded;
  return { groupBy, requestedGroupBy, expanded, groupByControlled: props.groupBy !== undefined, expandedControlled: props.expanded !== undefined };
}

export type GroupSyncInputsResult = { groupBy: readonly string[]; requestedGroupBy: readonly string[] | null; expanded: ExpandedState; groupByControlled: boolean; expandedControlled: boolean };
