import type { FilterNode, FilterOperator, FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { hasBlankOperand, isFilterGroup } from "@/registry/default/blocks/data-grid/data-grid-sdk";

export const MAX_SET_FILTER_ENTRIES = 1000;

type SetFilterSpec = FilterSpec & { operator: SetOperator };

/** `"auto"` writes the shorter of the checked and unchecked lists; the others always write that operator when the column allows it. */
export type SetFilterOperatorChoice = "auto" | "isAnyOf" | "isNoneOf";

type SetOperator = Exclude<SetFilterOperatorChoice, "auto">;

export type SetFilterPlan =
  | { status: "unchanged" }
  | { status: "blocked"; reason: "none-checked" | "too-many" }
  | { status: "apply"; filters: FilterNode[] };

export type SetFilterPlanInput = {
  /** Only the top-level set rows of `columnId` are the header filter's; set rows inside a group belong to the filter menu. */
  filters: readonly FilterNode[];
  columnId: string;
  keys: readonly string[];
  /** Original text per key, written into the filter values; a key without an entry is written as is. */
  texts?: ReadonlyMap<string, string> | undefined;
  checked: ReadonlySet<string>;
  allowed: readonly FilterOperator[];
  /** The column's `filter.matchCase`: keys and filter values compare with letter case. Default `false`. */
  matchCase?: boolean | undefined;
  /** Default `"auto"`. */
  operator?: SetFilterOperatorChoice | undefined;
};

/** The set-filter key of a text: the text itself under `matchCase`, else its lowercase form. */
export const setFilterKey = (text: string, matchCase = false): string => (matchCase ? text : text.toLowerCase());

/** A top-level set row of the column; a row without choices waits for its value and filters nothing, so the header filter leaves it alone. */
const isSetFilterOf = (node: FilterNode, columnId: string): node is SetFilterSpec =>
  !isFilterGroup(node) && node.columnId === columnId && (node.operator === "isAnyOf" || node.operator === "isNoneOf") && !hasBlankOperand(node);

const listOf = (filter: FilterSpec): string[] => (Array.isArray(filter.value) ? filter.value : []);

export function checkedKeysFromFilters(filters: readonly FilterNode[], columnId: string, keys: readonly string[], matchCase = false): Set<string> {
  const entries = filters.filter((f): f is SetFilterSpec => isSetFilterOf(f, columnId)).map((f) => ({ operator: f.operator, values: new Set(listOf(f).map((v) => setFilterKey(v, matchCase))) }));
  const checked = new Set<string>();
  for (const key of keys) {
    if (entries.every((e) => (e.operator === "isAnyOf") === e.values.has(key))) checked.add(key);
  }
  return checked;
}

/** The operator for a column with `filter.setValues`: `isNoneOf` when the column holds a top-level `isNoneOf` row, so the values it hides stay hidden, else `isAnyOf`. */
export const setValuesOperator = (filters: readonly FilterNode[], columnId: string): SetOperator =>
  filters.some((f) => isSetFilterOf(f, columnId) && f.operator === "isNoneOf") ? "isNoneOf" : "isAnyOf";

function chooseOperator(checkedCount: number, uncheckedCount: number, allowed: readonly FilterOperator[], existing: SetOperator | undefined, choice: SetFilterOperatorChoice): SetOperator {
  if (choice !== "auto" && allowed.includes(choice)) return choice;
  const canAny = allowed.includes("isAnyOf");
  const canNone = allowed.includes("isNoneOf");
  if (!canNone) return "isAnyOf";
  if (!canAny) return "isNoneOf";
  if (checkedCount !== uncheckedCount) return checkedCount < uncheckedCount ? "isAnyOf" : "isNoneOf";
  return existing ?? "isAnyOf";
}

const sameList = (a: readonly string[], b: readonly string[], matchCase: boolean) => {
  const left = new Set(a.map((v) => setFilterKey(v, matchCase)));
  const right = new Set(b.map((v) => setFilterKey(v, matchCase)));
  return left.size === right.size && [...left].every((v) => right.has(v));
};

const outsideValues = (entries: readonly FilterSpec[], known: ReadonlySet<string>, matchCase: boolean): string[] =>
  entries.flatMap(listOf).filter((v) => !known.has(setFilterKey(v, matchCase)));

/** The entry that keeps hiding values outside the list when every listed value is checked, or none. */
function keepOutsideValues(existing: readonly FilterSpec[], columnId: string, keys: readonly string[], known: ReadonlySet<string>, matchCase: boolean): FilterSpec | undefined {
  const anyOutside = outsideValues(existing.filter((f) => f.operator === "isAnyOf"), known, matchCase);
  if (anyOutside.length > 0) return { columnId, operator: "isAnyOf", value: [...keys, ...anyOutside] };
  const noneOutside = outsideValues(existing.filter((f) => f.operator === "isNoneOf"), known, matchCase);
  return noneOutside.length > 0 ? { columnId, operator: "isNoneOf", value: noneOutside } : undefined;
}

/** Replaces the column's set entries with `entry` at the first one's position (or appends it); `undefined` removes them. */
function placeSetEntry(filters: readonly FilterNode[], existing: readonly FilterNode[], entry: FilterSpec | undefined, matchCase: boolean): SetFilterPlan {
  if (!entry) return existing.length === 0 ? { status: "unchanged" } : { status: "apply", filters: filters.filter((f) => !existing.includes(f)) };
  const only = existing.length === 1 ? existing[0] : undefined;
  if (only !== undefined && !isFilterGroup(only) && only.operator === entry.operator && sameList(listOf(only), listOf(entry), matchCase)) return { status: "unchanged" };

  const next: FilterNode[] = [];
  let placed = false;
  for (const filter of filters) {
    if (!existing.includes(filter)) next.push(filter);
    else if (!placed) {
      next.push(entry);
      placed = true;
    }
  }
  if (!placed) next.push(entry);
  return { status: "apply", filters: next };
}

/**
 * Plans the `setFilterState` write for one column's set filter: replaces every `isAnyOf`/`isNoneOf`
 * entry of the column with the shorter of the checked and unchecked lists, using only operators
 * the column allows, and keeps every other filter.
 */
export function planSetFilter(input: SetFilterPlanInput): SetFilterPlan {
  const { filters, columnId, keys, checked, allowed, matchCase = false, operator: choice = "auto" } = input;
  const textOf = (key: string) => input.texts?.get(key) ?? key;
  const existing = filters.filter((f): f is SetFilterSpec => isSetFilterOf(f, columnId));
  const checkedKeys = keys.filter((key) => checked.has(key));
  const uncheckedKeys = keys.filter((key) => !checked.has(key));

  if (checkedKeys.length === 0) return { status: "blocked", reason: "none-checked" };

  const known = new Set(keys);
  let entry: FilterSpec | undefined;
  if (uncheckedKeys.length === 0) {
    entry = keepOutsideValues(existing, columnId, keys.map(textOf), known, matchCase);
    if (entry && listOf(entry).length > MAX_SET_FILTER_ENTRIES) return { status: "blocked", reason: "too-many" };
  } else {
    const operator = chooseOperator(checkedKeys.length, uncheckedKeys.length, allowed, existing[0]?.operator, choice);
    const outside = existing.length === 1 && existing[0]?.operator === operator ? outsideValues(existing, known, matchCase) : [];
    const value = [...(operator === "isAnyOf" ? checkedKeys : uncheckedKeys).map(textOf), ...outside];
    if (value.length > MAX_SET_FILTER_ENTRIES) return { status: "blocked", reason: "too-many" };
    entry = { columnId, operator, value };
  }

  return placeSetEntry(filters, existing, entry, matchCase);
}

export type SetValuesTogglePlanInput = {
  filters: readonly FilterNode[];
  columnId: string;
  /** Original text per key of every value the list showed. */
  known: ReadonlyMap<string, string>;
  /** The user's toggles, by key to checked. */
  toggles: ReadonlyMap<string, boolean>;
  matchCase?: boolean | undefined;
};

/**
 * Plans the write of a column that holds several top-level set rows, for a column with `filter.setValues` or a partial or server
 * value list; `undefined` for at most one.
 * Each row keeps its operator and every value no toggle names: a checked value joins every `isAnyOf` row and leaves every
 * `isNoneOf` row, and an unchecked value joins the first `isNoneOf` row, or leaves the `isAnyOf` rows when there is none.
 */
export function planSetValuesToggles(input: SetValuesTogglePlanInput): SetFilterPlan | undefined {
  const { filters, columnId, known, toggles, matchCase = false } = input;
  const existing = filters.filter((f): f is SetFilterSpec => isSetFilterOf(f, columnId));
  if (existing.length < 2) return undefined;
  const rows = existing.map((spec) => ({ spec, list: new Map(listOf(spec).map((v) => [setFilterKey(v, matchCase), v])) }));
  const firstNone = rows.find((row) => row.spec.operator === "isNoneOf");
  const check = (key: string, text: string) => {
    for (const { spec, list } of rows) {
      if (spec.operator === "isNoneOf") list.delete(key);
      else if (!list.has(key)) list.set(key, text);
    }
  };
  const uncheck = (key: string, text: string) => {
    if (firstNone) firstNone.list.set(key, text);
    else for (const { list } of rows) list.delete(key);
  };
  for (const [key, on] of toggles) {
    if (on === rows.every(({ spec, list }) => (spec.operator === "isAnyOf") === list.has(key))) continue;
    (on ? check : uncheck)(key, known.get(key) ?? key);
  }

  const next = rows.map(({ spec, list }) => {
    const values = [...list.values()];
    return { before: spec, values, spec: { ...spec, value: values } };
  });
  if (next.some((row) => row.values.length > MAX_SET_FILTER_ENTRIES)) return { status: "blocked", reason: "too-many" };
  const kept = next.filter((row) => row.spec.operator === "isAnyOf" || row.values.length > 0);
  if (kept.some((row) => row.values.length === 0) || checkedKeysFromFilters(kept.map((row) => row.spec), columnId, [...known.keys()], matchCase).size === 0) return { status: "blocked", reason: "none-checked" };
  if (next.every((row) => sameList(row.values, listOf(row.before), matchCase))) return { status: "unchanged" };
  const nextOf = new Map<FilterNode, (typeof next)[number]>(next.map((row) => [row.before, row]));
  return {
    status: "apply",
    filters: filters.flatMap((f) => {
      const row = nextOf.get(f);
      return row === undefined ? [f] : kept.includes(row) ? [row.spec] : [];
    }),
  };
}

export type ServerSetFilterPlanInput = {
  filters: readonly FilterNode[];
  columnId: string;
  /** Every value a server list showed so far, by key to original text; the full value set is unknown. */
  known: ReadonlyMap<string, string>;
  checked: ReadonlySet<string>;
  allowed: readonly FilterOperator[];
  matchCase?: boolean | undefined;
  /** Default `"auto"`: `isNoneOf` when the column already holds one such entry or allows no `isAnyOf`. */
  operator?: SetFilterOperatorChoice | undefined;
};

/**
 * Plans the write for a set filter over a server value list. The list can be partial, so the entry
 * lists the checked texts (`isAnyOf`), or the unchecked texts when the column already holds one
 * `isNoneOf` entry or allows no `isAnyOf`. Existing values the lists never showed stay.
 */
export function planServerSetFilter(input: ServerSetFilterPlanInput): SetFilterPlan {
  const { filters, columnId, known, checked, allowed, matchCase = false, operator: choice = "auto" } = input;
  const existing = filters.filter((f): f is SetFilterSpec => isSetFilterOf(f, columnId));
  const keepsNone = existing.length === 1 && existing[0]?.operator === "isNoneOf";
  const wanted: SetOperator = choice === "auto" ? (keepsNone ? "isNoneOf" : "isAnyOf") : choice;
  const operator: SetOperator = allowed.includes("isNoneOf") && (wanted === "isNoneOf" || !allowed.includes("isAnyOf")) ? "isNoneOf" : "isAnyOf";
  const picked = [...known].filter(([key]) => checked.has(key) === (operator === "isAnyOf")).map(([, text]) => text);
  const outside = existing.length === 1 && existing[0]?.operator === operator ? outsideValues(existing, new Set(known.keys()), matchCase) : [];
  const value = [...picked, ...outside];
  if (value.length > MAX_SET_FILTER_ENTRIES) return { status: "blocked", reason: "too-many" };
  if (operator === "isAnyOf" && value.length === 0) return { status: "blocked", reason: "none-checked" };
  return placeSetEntry(filters, existing, value.length === 0 ? undefined : { columnId, operator, value }, matchCase);
}
