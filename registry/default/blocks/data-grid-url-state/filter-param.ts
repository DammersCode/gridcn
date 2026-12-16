import type { FilterGroup, FilterNode, FilterOperatorInput, FilterSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_FILTER_GROUP_DEPTH, filterOperatorInput, groupChildren, isFilterGroup } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { isFilterOperator } from "./filter-operators";
import { safeDecode } from "./sort-param";

/** In-value separator for `isBetween`'s two-part value. `encodeURIComponent` leaves `~` in its unreserved set untouched, so a literal `~` inside a bound must be escaped separately (see {@link encodeRangePart}) to stay unambiguous against the separator. */
const RANGE_SEPARATOR = "~";

/** In-value separator for the `isAnyOf` and `isNoneOf` choice lists. `encodeURIComponent` escapes a literal `|` inside a choice to `%7C`, so the raw separator can never collide with a choice's own characters. */
const ANYOF_SEPARATOR = "|";

/** Token for an empty list entry (the "(Blanks)" value). `encodeURIComponent` never emits a lone `%`, so no encoded value collides with it, and a sole empty entry stays distinct from an empty list. */
const EMPTY_ENTRY_TOKEN = "%";

/** A hand-edited URL must not express an unbounded view state; filter segments beyond the cap are dropped. */
const MAX_URL_FILTERS = 64;

/** Groups kept from a URL; the `[` and `]` segments are bounded separately from the leaf rows. */
const MAX_URL_FILTER_GROUPS = 16;

/** Raw comma-separated segments read before parsing stops; bounds the work a URL of empty segments can cost. */
const MAX_URL_FILTER_SEGMENTS = MAX_URL_FILTERS * 4;

const GROUP_CLOSE = "]";

/** Longest decoded filter value (or choice, or range bound) a URL can carry; a segment above it is dropped, never cut, so a link cannot mean another filter. */
const MAX_URL_FILTER_VALUE_LENGTH = 1000;

/** Bound for one `isAnyOf` or `isNoneOf` list parsed from a URL when the caller names no per-column limit. */
const DEFAULT_MAX_ANYOF_CHOICES = 1000;

/** Options for {@link parseFilterState}. */
export type ParseFilterStateOptions = {
  /** Most entries an `isAnyOf` or `isNoneOf` list of this column can hold, usually its number of `choices`. Returns `undefined` for the 1000 default. */
  maxChoices?: ((columnId: string) => number | undefined) | undefined;
  /** The value shape of a custom operator registered on the column, or `undefined` when the column does not register it; a segment with an unregistered operator is dropped. */
  operatorInput?: ((columnId: string, operator: string) => FilterOperatorInput | undefined) | undefined;
  /** The lowercased values an `isAnyOf` or `isNoneOf` list of the column can keep, or `undefined` to check nothing. An entry whose lowercased text is outside the set is dropped; the blank entry stays. */
  choiceValues?: ((columnId: string) => ReadonlySet<string> | undefined) | undefined;
  /** Receives the number of list entries dropped for falling outside {@link ParseFilterStateOptions.choiceValues}. */
  onUnknownChoices?: ((columnId: string, count: number) => void) | undefined;
};

/** Options for {@link serializeFilterState}. */
export type SerializeFilterStateOptions = Pick<ParseFilterStateOptions, "operatorInput" | "maxChoices">;

/** The entries of a set filter list that `choiceValues` allows, compared without case as `isAnyOf` matches; `null` when none of a non-empty list is left. */
function knownChoices(columnId: string, operator: string, value: FilterSpec["value"], options: ParseFilterStateOptions): FilterSpec["value"] | null {
  const allowed = (operator === "isAnyOf" || operator === "isNoneOf") && Array.isArray(value) ? options.choiceValues?.(columnId) : undefined;
  if (!allowed || !Array.isArray(value)) return value;
  const kept = value.filter((entry) => entry === "" || allowed.has(entry.toLowerCase()));
  if (kept.length === value.length) return value;
  options.onUnknownChoices?.(columnId, value.length - kept.length);
  return kept.length === 0 ? null : kept;
}

/** `encodeURIComponent` plus escaping the one character it doesn't (`~`), so a literal tilde in a bound never collides with {@link RANGE_SEPARATOR}. */
function encodeRangePart(part: string): string {
  return encodeURIComponent(part).replace(/~/g, "%7E");
}

function encodeFilterValue(input: FilterOperatorInput, value: FilterSpec["value"]): string {
  if (value === undefined) return "";
  if (Array.isArray(value) && input === "range") return `${encodeRangePart(value[0])}${RANGE_SEPARATOR}${encodeRangePart(value[1])}`;
  if (Array.isArray(value)) return value.map((entry) => (entry === "" ? EMPTY_ENTRY_TOKEN : encodeURIComponent(entry))).join(ANYOF_SEPARATOR);
  return encodeURIComponent(value);
}

/**
 * Compact URL encoding for a {@link FilterNode}[]: comma-separated `columnId:operator:value` triples
 * (`value` omitted for operators with none, e.g. `empty`/`notEmpty`), column id and value
 * percent-encoded. `isBetween`'s two-value range encodes as `min~max`, the `isAnyOf` and `isNoneOf` choice lists as
 * `a|b|c` (each choice percent-encoded, so the raw `|` separator can never collide) — both still
 * one `value` field, so every other operator's format — and any URL generated before those
 * operators existed — round-trips unchanged. An empty list entry encodes as the lone token `%`
 * (`a|%`), so `[""]` differs from `[]`; a part left empty by hand-editing still reads as an empty entry. `filterId` is never serialized — it's a transient
 * list-rendering identity the store re-derives on parse, not part of the filter's meaning.
 * A {@link FilterGroup} is an open segment `[or` or `[and`, its children, and a closing `]` segment;
 * `encodeURIComponent` escapes `[` and `]`, so no id or value can imitate one. A group nests one more
 * group at most; deeper and empty groups are not written.
 *
 * @example serializeFilterState([{ columnId: "age", operator: "gt", value: "30" }])
 * // => "age:gt:30"
 * @example serializeFilterState([{ columnId: "name", operator: "empty" }])
 * // => "name:empty:"
 * @example serializeFilterState([{ columnId: "age", operator: "isBetween", value: ["10", "30"] }])
 * // => "age:isBetween:10~30"
 * @example serializeFilterState([{ columnId: "status", operator: "isAnyOf", value: ["new", "open"] }])
 * // => "status:isAnyOf:new|open"
 * @example serializeFilterState([{ join: "or", filters: [{ columnId: "a", operator: "equals", value: "1" }] }])
 * // => "[or,a:equals:1,]"
 * @example serializeFilterState([{ join: "and", not: true, filters: [{ columnId: "a", operator: "equals", value: "1" }] }])
 * // => "[notand,a:equals:1,]"
 */
export function serializeFilterState(filters: readonly FilterNode[], options: SerializeFilterStateOptions = {}): string {
  const segments: string[] = [];
  writeNodes(filters, 0, segments, options, false);
  return segments.join(",");
}

/** Returns true when it skipped a node the reader would not keep. */
function writeNodes(nodes: readonly FilterNode[], depth: number, segments: string[], options: SerializeFilterStateOptions, negated: boolean): boolean {
  let lost = false;
  for (const node of nodes) {
    if (!isFilterGroup(node)) {
      const input = isFilterOperator(node.operator) ? filterOperatorInput(node.operator) : (options.operatorInput?.(node.columnId, node.operator) ?? "single");
      if (!readerKeeps(node, options, negated)) {
        lost = true;
        continue;
      }
      segments.push(`${encodeURIComponent(node.columnId)}:${encodeURIComponent(node.operator)}:${encodeFilterValue(input, node.value)}`);
      continue;
    }
    const children = groupChildren(node);
    if (depth >= MAX_FILTER_GROUP_DEPTH || children.length === 0) {
      lost = true;
      continue;
    }
    const start = segments.length;
    const own = node.not === true;
    segments.push(`[${own ? "not" : ""}${node.join === "or" ? "or" : "and"}`);
    const childLost = writeNodes(children, depth + 1, segments, options, negated || own);
    if (childLost) lost = true;
    // a negated group missing a term would match other rows, so it is not written
    if (segments.length === start + 1 || (own && childLost)) segments.length = start;
    else segments.push(GROUP_CLOSE);
  }
  return lost;
}

function valueStrings(value: FilterSpec["value"]): readonly string[] {
  if (Array.isArray(value)) return value;
  return typeof value === "string" ? [value] : [];
}

/** True unless {@link parseFilterState} would drop the leaf. An `isAnyOf` list over its bound stays and the reader cuts it. */
function readerKeeps(node: FilterSpec, options: SerializeFilterStateOptions, negated: boolean): boolean {
  if (valueStrings(node.value).some((part) => part.length > MAX_URL_FILTER_VALUE_LENGTH)) return false;
  if ((node.operator !== "isNoneOf" && !(negated && node.operator === "isAnyOf")) || !Array.isArray(node.value)) return true;
  return node.value.length <= (options.maxChoices?.(node.columnId) ?? DEFAULT_MAX_ANYOF_CHOICES);
}

/** Sentinel distinguishing "decode failed, drop the segment" from a legitimately-empty decoded value (`""`). */
const DECODE_FAILED = Symbol("decode-failed");

/** Decodes a segment's value part per `operator`: `isBetween` splits on {@link RANGE_SEPARATOR} into a tuple, `isAnyOf` and `isNoneOf` split on {@link ANYOF_SEPARATOR} into a choice list (empty value = empty list), everything else stays a plain string. Malformed input (wrong tuple arity, bad percent-encoding) returns {@link DECODE_FAILED}. */
function decodeFilterValue(operator: string, input: FilterOperatorInput, raw: string, maxChoices: number, negated: boolean): FilterSpec["value"] | typeof DECODE_FAILED {
  if (input === "list") {
    if (raw === "") return [];
    const parts: string[] = [];
    // one entry past the bound tells an over-long list from an exact fit without splitting the whole value
    for (const rawPart of raw.split(ANYOF_SEPARATOR, maxChoices + 1)) {
      if (parts.length >= maxChoices) {
        // a truncated exclusion list would match more rows than the link meant
        if (operator === "isNoneOf" || negated) return DECODE_FAILED;
        break;
      }
      const decoded = rawPart === EMPTY_ENTRY_TOKEN ? "" : safeDecode(rawPart);
      if (decoded === null || decoded.length > MAX_URL_FILTER_VALUE_LENGTH) return DECODE_FAILED;
      parts.push(decoded);
    }
    return parts;
  }
  if (input !== "range") {
    const decoded = safeDecode(raw);
    return decoded === null || decoded.length > MAX_URL_FILTER_VALUE_LENGTH ? DECODE_FAILED : decoded;
  }
  const parts = raw.split(RANGE_SEPARATOR);
  if (parts.length !== 2) return DECODE_FAILED;
  const [min, max] = parts.map(safeDecode);
  if (min == null || max == null || min.length > MAX_URL_FILTER_VALUE_LENGTH || max.length > MAX_URL_FILTER_VALUE_LENGTH) return DECODE_FAILED;
  return [min, max];
}

/**
 * Inverse of {@link serializeFilterState}. Malformed segments (unknown operator, empty/undecodable
 * column id, wrong field count, malformed `isBetween` range or `isAnyOf` / `isNoneOf` list) are dropped silently
 * rather than throwing — a corrupt/hand-edited URL degrades to fewer filters, never an error.
 * Parsing stops after 256 raw segments. The parsed tree is capped at 64 filter rows and 16 groups, and each `isAnyOf`
 * list at `options.maxChoices(columnId)` entries (1000 by default), and keeps only the list entries `options.choiceValues` allows; a segment whose decoded value, choice, or range bound
 * exceeds 1,000 characters is dropped; the first segments win, so a
 * hand-edited URL cannot express an unbounded filter set. A group opener deeper than the nesting cap,
 * with an unknown join, or over the group cap drops its whole subtree; a stray `]` is ignored, an
 * unclosed group closes at the end, and an empty group is dropped. An `isNoneOf` list over its bound drops
 * the whole segment. A negated group (`[notand`, `[notor`) that loses a child or is left unclosed is dropped whole.
 * Every filter parses without a `filterId`; the store backfills a fresh stable one on the next sync.
 *
 * @example parseFilterState("age:gt:30") // => [{ columnId: "age", operator: "gt", value: "30" }]
 * @example parseFilterState("name:empty:") // => [{ columnId: "name", operator: "empty", value: "" }]
 * @example parseFilterState("age:isBetween:10~30") // => [{ columnId: "age", operator: "isBetween", value: ["10", "30"] }]
 * @example parseFilterState("status:isAnyOf:new|open") // => [{ columnId: "status", operator: "isAnyOf", value: ["new", "open"] }]
 * @example parseFilterState("garbage") // => []
 */
export function parseFilterState(raw: string, options: ParseFilterStateOptions = {}): FilterNode[] {
  if (!raw) return [];
  type Frame = { join: FilterGroup["join"]; not: boolean; filters: FilterNode[]; dropped: boolean; lostChild: boolean };
  const root: Frame = { join: "and", not: false, filters: [], dropped: false, lostChild: false };
  const stack: Frame[] = [root];
  let leaves = 0;
  let groups = 0;
  const loseChild = () => stack.forEach((frame) => (frame.lostChild = true));
  // root is never popped, so the fallback is never taken
  const top = () => stack[stack.length - 1] ?? root;
  const closeTop = (closed: boolean) => {
    const frame = stack.pop();
    if (frame === undefined) return;
    // a negated group missing a term would match different rows, so it goes whole
    if (frame.dropped || frame.filters.length === 0 || (frame.not && (frame.lostChild || !closed))) return loseChild();
    top().filters.push(frame.not ? { join: frame.join, not: true, filters: frame.filters } : { join: frame.join, filters: frame.filters });
  };
  let start = 0;
  for (let read = 0; read < MAX_URL_FILTER_SEGMENTS && start <= raw.length; read++) {
    const comma = raw.indexOf(",", start);
    const end = comma === -1 ? raw.length : comma;
    const segment = raw.slice(start, end);
    start = end + 1;
    if (segment === GROUP_CLOSE) {
      if (stack.length > 1) closeTop(true);
      continue;
    }
    if (segment.startsWith("[")) {
      const join = segment === "[or" || segment === "[notor" ? "or" : segment === "[and" || segment === "[notand" ? "and" : undefined;
      const parent = top();
      const dropped = parent.dropped || join === undefined || stack.length > MAX_FILTER_GROUP_DEPTH || groups >= MAX_URL_FILTER_GROUPS;
      if (!dropped) groups++;
      stack.push({ join: join ?? "and", not: segment.startsWith("[not"), filters: [], dropped, lostChild: false });
      continue;
    }
    // past the cap, keep reading so the closing `]` of an open group still counts
    if (leaves >= MAX_URL_FILTERS) { loseChild(); continue; }
    const parts = segment.split(":");
    if (parts.length !== 3) { loseChild(); continue; }
    const [columnId, operator, rawValue] = parts;
    if (!columnId || operator === undefined || rawValue === undefined) { loseChild(); continue; }
    const decodedId = safeDecode(columnId);
    const decodedOperator = safeDecode(operator);
    if (decodedId === null || decodedId === "" || decodedOperator === null) { loseChild(); continue; }
    const input = isFilterOperator(decodedOperator) ? filterOperatorInput(decodedOperator) : options.operatorInput?.(decodedId, decodedOperator);
    if (input === undefined) { loseChild(); continue; }
    const value = decodeFilterValue(decodedOperator, input, rawValue, options.maxChoices?.(decodedId) ?? DEFAULT_MAX_ANYOF_CHOICES, stack.some((open) => open.not));
    if (value === DECODE_FAILED) { loseChild(); continue; }
    const frame = top();
    if (frame.dropped) { loseChild(); continue; }
    const known = knownChoices(decodedId, decodedOperator, value, options);
    if (known === null) { loseChild(); continue; }
    frame.filters.push({ columnId: decodedId, operator: decodedOperator, value: known });
    leaves++;
  }
  while (stack.length > 1) closeTop(false);
  return root.filters;
}
