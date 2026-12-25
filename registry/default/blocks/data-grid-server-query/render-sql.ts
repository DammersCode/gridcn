import { isTextual, type NumericType, type PlanColumn } from "./column-map";
import { QueryError } from "./errors";
import type { AdapterCapabilities } from "./create-grid-query";
import { LIKE_ESCAPE, escapeLike } from "./like";
import type { GroupsPlan, Operand, OrderTerm, Predicate, Test, ValuesPlan } from "./plan";
import { toSafeText } from "./safe-text";
import { decimalToString, parseDecimal } from "./operands";

/** What a SQL adapter that renders through {@link createSqlRenderer} supports on `dialect`. */
export function sqlCapabilities(dialect: SqlAlgebra<unknown>["dialect"]): AdapterCapabilities {
  return {
    caseInsensitiveText: dialect === "pg" ? "collation" : "ascii",
    likeEscape: true,
    literalAsterisk: true,
    nullsLast: "native",
    aggregates: true,
    groupBy: true,
    localDayGrouping: dialect === "pg",
    exactInstantKeys: true,
    millisecondInstantKeys: dialect === "pg",
    pivot: true,
  };
}

/**
 * The SQL parts that an adapter gives `createSqlRenderer`: raw text, bound values, joins, and column references, in its dialect.
 * The renderer holds every semantic decision. `raw` takes text from the closed tables of the renderer only; `param` binds a
 * value; `column` is a qualified identifier from the column map.
 */
export type SqlAlgebra<S> = {
  dialect: "pg" | "sqlite";
  raw(text: string): S;
  param(value: unknown): S;
  column(column: PlanColumn): S;
  /** Concatenates fragments with no separator. */
  cat(...parts: S[]): S;
  /** Wraps a fragment a `customOperators` handler returned in the ORM's own type. */
  native(value: unknown): S;
  /** The table of the columns, as a `FROM` clause names it. An adapter with the `treeFilter` capability needs it. */
  table?: S | undefined;
};

/** The handler of a custom filter operator: it gets the column and the filter value. */
export type CustomHandler = (ctx: { column: PlanColumn; value: unknown }) => unknown;

const CMP_SQL: Readonly<Record<"gt" | "gte" | "lt" | "lte", string>> = { gt: " > ", gte: " >= ", lt: " < ", lte: " <= " };
const KEY_SQL: Readonly<Record<"gt" | "lt" | "eq", string>> = { gt: " > ", lt: " < ", eq: " = " };

const PG_ARRAY_TYPES: Readonly<Record<Exclude<NumericType, "float">, string>> = { int2: "int2[]", int4: "int4[]", int8: "int8[]", decimal: "numeric[]" };

/**
 * The forms of a decimal that equal a stored SQLite value: its digits for a TEXT column, and the double for a stored
 * number or the `2.0` that SQLite writes for one. A double that loses digits stays out, so it matches no other value.
 */
function sqliteDecimalForms(digits: string): (string | number)[] {
  const n = Number(digits);
  const kept = parseDecimal(String(n));
  return kept && decimalToString(kept) === digits ? [digits, n] : [digits];
}

const idText = (value: Operand): string => (value.kind === "bigint" ? value.v.toString() : toSafeText(value.v));

/** The CTE that holds the group keys of one pivot page, and its key column. */
const pivotPage = { name: "gridcn_page", key: "k" } as const;

/** The CTE that holds the ids above the matches of a tree filter. */
const keptParents = "gridcn_kept";

/** The algebra's joins, value operands, blank and LIKE tests, shared by every renderer part. */
function sqlParts<S>(a: SqlAlgebra<S>) {
  const { raw, param, cat, column: ref } = a;
  const pg = a.dialect === "pg";
  const escapeClause = raw(` ESCAPE '${LIKE_ESCAPE}'`);

  const join = (parts: S[], separator: string): S => cat(...parts.flatMap((part, index) => (index === 0 ? [part] : [raw(separator), part])));
  const group = (inner: S): S => cat(raw("("), inner, raw(")"));
  const subject = (column: PlanColumn): S => (pg && column.native ? cat(ref(column), raw("::text")) : ref(column));

  function operand(value: Operand, column: PlanColumn): S {
    switch (value.kind) {
      case "text":
      case "date":
        return param(value.v);
      case "boolean":
        return param(pg ? value.v : value.v ? 1 : 0);
      case "bigint":
        return param(column.numeric === "int8" ? (pg ? value.v.toString() : value.v) : Number(value.v));
      case "number":
        if (column.numeric === "float" || !pg) return param(Number(value.v));
        return cat(param(value.v), raw("::numeric"));
      case "instant":
        if (column.storage === "epoch-ms") return param(Date.parse(value.v));
        if (column.storage === "epoch-s") return param(Date.parse(value.v) / 1000);
        if (column.storage === "iso-text" || !pg) return param(value.v);
        return cat(param(value.v), raw("::timestamptz"));
    }
  }

  /** The bound values that equal `value`, as an `IN` list holds them: one, or the forms of a SQLite decimal. */
  function equals(value: Operand, column: PlanColumn): S[] {
    return !pg && column.numeric === "decimal" ? sqliteDecimalForms(toSafeText(value.v)).map(param) : [operand(value, column)];
  }

  function blank(column: PlanColumn, negate: boolean): S {
    const col = ref(column);
    if (!isTextual(column) || column.keepBlankText || column.native) return cat(col, raw(negate ? " IS NOT NULL" : " IS NULL"));
    return negate ? group(cat(col, raw(" IS NOT NULL AND "), col, raw(" <> ''"))) : group(cat(col, raw(" IS NULL OR "), col, raw(" = ''")));
  }

  /** `expr LIKE pattern ESCAPE '!'` for contains/startsWith/endsWith/equals in the case policy of the column. */
  function like(expr: S, mode: "contains" | "startsWith" | "endsWith" | "equals", text: string, caseSensitive: boolean): S {
    if (mode === "equals") {
      if (caseSensitive) return cat(expr, raw(" = "), param(text));
      return pg ? cat(raw("lower("), expr, raw(") = lower("), param(text), raw(")")) : cat(expr, raw(" = "), param(text), raw(" COLLATE NOCASE"));
    }
    if (caseSensitive && !pg) {
      if (mode === "contains") return cat(raw("instr("), expr, raw(", "), param(text), raw(") > 0"));
      if (mode === "startsWith") return cat(raw("substr("), expr, raw(", 1, length("), param(text), raw(")) = "), param(text));
      return cat(raw("substr("), expr, raw(", -length("), param(text), raw(")) = "), param(text));
    }
    const escaped = escapeLike(text, LIKE_ESCAPE);
    const pattern = mode === "contains" ? `%${escaped}%` : mode === "startsWith" ? `${escaped}%` : `%${escaped}`;
    return cat(expr, raw(pg && !caseSensitive ? " ILIKE " : " LIKE "), param(pattern), escapeClause);
  }

  const withBlankGuard = (column: PlanColumn, body: S): S =>
    isTextual(column) && !column.keepBlankText && !column.native ? group(cat(body, raw(" AND "), ref(column), raw(" <> ''"))) : body;

  return { raw, param, cat, ref, pg, join, group, subject, operand, equals, blank, like, withBlankGuard };
}

type SqlParts<S> = ReturnType<typeof sqlParts<S>>;

/** The membership tests: a set filter's value list and a bound id list. */
function sqlLists<S>({ raw, param, cat, ref, pg, join, group, subject, operand, equals, blank }: SqlParts<S>) {
  function inList(column: PlanColumn, test: Extract<Test, { k: "in" }>): S {
    const col = ref(column);
    const folded = !test.caseSensitive && isTextual(column);
    const lhs = folded ? cat(raw("lower("), subject(column), raw(")")) : subject(column);
    const list = group(join(test.values.flatMap((value) => (folded ? cat(raw("lower("), operand(value, column), raw(")")) : equals(value, column))), ", "));
    const member = cat(lhs, raw(" IN "), list);
    if (!test.negate) return test.blank ? group(cat(member, raw(" OR "), blank(column, false))) : member;
    if (test.blank) return group(cat(lhs, raw(" NOT IN "), list, raw(" AND "), blank(column, true)));
    return group(cat(col, raw(" IS NULL OR "), lhs, raw(" NOT IN "), list));
  }

  /** A SQLite decimal list as one JSON text. `json_each` values take no column affinity, so each double also comes as the text that SQLite writes for it. */
  function sqliteDecimalIds(values: readonly Operand[]): S {
    const real = (n: number): string => (/[.e]/.test(String(n)) ? String(n) : `${n}.0`);
    const items = values.flatMap((value) => sqliteDecimalForms(idText(value))).map((form) => (typeof form === "number" ? real(form) : JSON.stringify(form)));
    const list = '"gridcn_ids"';
    return cat(raw(`(WITH ${list} AS (SELECT value FROM json_each(`), param(`[${items.join(",")}]`), raw(`)) SELECT value FROM ${list} UNION ALL SELECT CAST(value AS TEXT) FROM ${list} WHERE typeof(value) = 'real')`));
  }

  /** One bound list: a PostgreSQL array of the key type, a JSON array text on SQLite. */
  function idList(column: PlanColumn, t: Extract<Test, { k: "ids" }>): S {
    if (!pg) {
      if (column.numeric === "decimal") {
        const col = ref(column);
        if (!t.negate) return cat(col, raw(" IN "), sqliteDecimalIds(t.values));
        // An excluded `2.5` also excludes a stored text `2.50`, whose row id is the same.
        const trimmed = cat(raw("CASE WHEN typeof("), col, raw(") = 'text' AND instr("), col, raw(", '.') AND NOT instr(lower("), col, raw("), 'e') THEN rtrim(rtrim("), col, raw(", '0'), '.') ELSE "), col, raw(" END"));
        return cat(trimmed, raw(" NOT IN "), sqliteDecimalIds(t.values));
      }
      // An excluded uuid in another case than its stored text would select the row, so exclusion folds case; selection
      // compares the stored form exactly and keeps the key index.
      const folded = t.negate && column.native === "uuid";
      const text = (value: Operand) => (folded ? idText(value).toLowerCase() : idText(value));
      const json = `[${t.values.map((value) => (value.kind === "bigint" ? idText(value) : JSON.stringify(text(value)))).join(",")}]`;
      const lhs = folded ? cat(raw("lower("), ref(column), raw(")")) : ref(column);
      return cat(lhs, raw(t.negate ? " NOT IN " : " IN "), raw("(SELECT value FROM json_each("), param(json), raw("))"));
    }
    // every number column has `numeric` (defineColumnMap); numeric[] would take any number
    // `real` and `char(n)` compare in their own type only, so a float or a plain text list takes the type of the column.
    const cast = column.kind === "number" ? (column.numeric === "float" ? "" : `::${PG_ARRAY_TYPES[column.numeric ?? "decimal"]}`) : column.native === "uuid" ? "::uuid[]" : column.native === "enum" ? "::text[]" : "";
    const lhs = column.native === "enum" ? subject(column) : ref(column);
    const member = cat(lhs, raw(" = ANY("), param(t.values.map(idText)), raw(`${cast})`));
    return t.negate ? cat(raw("NOT "), group(member)) : member;
  }

  return { inList, idList };
}

/** The filter predicate of a plan over the algebra `a`. */
function sqlPredicate<S>(parts: SqlParts<S>, a: SqlAlgebra<S>, customHandlers: ReadonlyMap<string, CustomHandler>) {
  const { raw, param, cat, ref, pg, join, group, subject, operand, equals, blank, like, withBlankGuard } = parts;
  const { inList, idList } = sqlLists(parts);

  /** The matches, and the ids above them: a climb by primary key. `UNION` drops an id already found, so a cycle ends and no row is walked twice. */
  function kept(key: S, { parent, match, scope }: Extract<Test, { k: "kept" }>): S {
    if (a.table === undefined) throw new Error("createSqlRenderer: a tree filter needs `table` in the algebra; pass it, or leave the capability `treeFilter` off");
    const select = cat(raw("SELECT "), ref(parent), raw(" FROM "), a.table);
    const hasParent = cat(blank({ ...parent, keepBlankText: false }, true), raw(" AND "));
    return group(cat(
      predicate(match), raw(" OR "), key, raw(` IN (WITH RECURSIVE "${keptParents}" ("id") AS (`), select, raw(" WHERE "), hasParent, predicate(match),
      raw(" UNION "), select, raw(` INNER JOIN "${keptParents}" ON `), key, raw(` = "${keptParents}"."id" WHERE `), hasParent, predicate(scope),
      // PostgreSQL overrates the rows of a recursive CTE and then scans them once per row; DISTINCT keeps the estimate low enough to hash.
      raw(`) SELECT DISTINCT "id" FROM "${keptParents}")`),
    ));
  }

  /** `col = value`, or its negation, over every bound form of the value. */
  function equality(column: PlanColumn, value: Operand, negate: boolean): S {
    const forms = equals(value, column);
    const [only] = forms;
    if (forms.length === 1 && only !== undefined) return cat(ref(column), raw(negate ? " <> " : " = "), only);
    return cat(ref(column), raw(negate ? " NOT IN " : " IN "), group(join(forms, ", ")));
  }

  function test(column: PlanColumn, t: Test): S {
    const col = ref(column);
    switch (t.k) {
      case "eq":
      case "exact":
        return equality(column, t.value, false);
      case "ne":
        return group(cat(equality(column, t.value, true), raw(" OR "), col, raw(" IS NULL")));
      case "blank":
        return blank(column, t.negate);
      case "text": {
        const body = like(subject(column), t.mode, t.text, t.caseSensitive);
        return t.negate ? group(cat(col, raw(" IS NULL OR NOT ("), body, raw(")"))) : body;
      }
      case "cmp":
        return withBlankGuard(column, cat(col, raw(CMP_SQL[t.op]), operand(t.value, column)));
      case "range": {
        const parts: S[] = [];
        if (t.lo) parts.push(cat(col, raw(" >= "), operand(t.lo, column)));
        if (t.hi) parts.push(cat(col, raw(t.hiExclusive ? " < " : " <= "), operand(t.hi, column)));
        const [only] = parts;
        const body = parts.length === 1 && only !== undefined ? only : group(join(parts, " AND "));
        return withBlankGuard(column, body);
      }
      case "in":
        return inList(column, t);
      case "ids":
        return idList(column, t);
      case "key":
        // The bare column, no `::text` cast and no blank guard, so the comparison follows ORDER BY (a native enum sorts by declaration).
        if (t.op === "null" || !t.value) return cat(col, raw(" IS NULL"));
        // A SQLite decimal binds as text, so the column's own affinity converts it, never a JS double.
        if (!pg && column.numeric === "decimal") return cat(col, raw(KEY_SQL[t.op]), param(t.value.v));
        return cat(col, raw(KEY_SQL[t.op]), operand(t.value, column));
      case "kept":
        return kept(col, t);
      case "custom": {
        const handler = customHandlers.get(t.id);
        if (!handler) throw new Error(`customOperators: no handler for "${t.id}"`);
        return a.native(handler({ column, value: t.value }));
      }
    }
  }

  function predicate(p: Predicate): S {
    switch (p.t) {
      case "true":
        return raw("1 = 1");
      case "false":
        return raw("1 = 0");
      case "leaf":
        return test(p.column, p.test);
      case "not":
        return group(cat(group(predicate(p.item)), raw(" IS NOT TRUE")));
      default:
        return group(join(p.items.map(predicate), p.t === "and" ? " AND " : " OR "));
    }
  }

  return predicate;
}

/** The value and group keys of a column, and the reducers over it. */
function sqlKeys<S>({ raw, cat, ref, pg, join, subject }: SqlParts<S>, predicate: (p: Predicate) => S) {
  function orderBy(terms: readonly OrderTerm[]): S {
    return join(terms.map((term) => cat(ref(term.column), raw(term.direction === "asc" ? " ASC NULLS LAST" : " DESC NULLS LAST"))), ", ");
  }

  /** The text form the set filter searches and a value query matches. */
  function textForm(column: PlanColumn, timeZone?: string): S {
    const col = ref(column);
    if (column.kind === "checkbox") return pg ? cat(col, raw("::text")) : cat(raw("CASE "), col, raw(" WHEN 1 THEN 'true' WHEN 0 THEN 'false' END"));
    if (column.kind === "date" && column.time) return dayKey(column, timeZone);
    if (column.kind === "text" || column.kind === "select") return subject(column);
    return cat(raw("CAST("), col, raw(" AS text)"));
  }

  /** The group key of a set value: the local day for instants, the value elsewhere. */
  function dayKey(column: PlanColumn, timeZone = "UTC"): S {
    const col = ref(column);
    if (pg) {
      if (column.storage !== "native") throw new QueryError("unsupported", ["columnId"], 'map the column with storage: "native" to list its set values on PostgreSQL');
      if (/^[+-]/.test(timeZone)) throw new QueryError("unsupported", ["columnId"], "pass an IANA zone, not a fixed offset, as timeZone to list set values of a time column on PostgreSQL");
      if (!/^[A-Za-z0-9_+\-/:]+$/.test(timeZone)) throw new Error('gridcn query layer: timeZone holds characters a zone name never has; pass an IANA zone name such as "Europe/Berlin"');
      // The cast reads a `timestamp` column as the day filter does; on `timestamptz` it does nothing.
      return cat(raw("("), col, raw(`::timestamptz AT TIME ZONE '${timeZone}')::date::text`));
    }
    if (timeZone !== "UTC") throw new QueryError("unsupported", ["columnId"], 'pass timeZone: "UTC" to list set values of a time column on SQLite');
    if (column.storage === "epoch-ms") return cat(raw("date("), col, raw(" / 1000, 'unixepoch')"));
    if (column.storage === "epoch-s") return cat(raw("date("), col, raw(", 'unixepoch')"));
    return cat(raw("date("), col, raw(")"));
  }

  function valueKey(column: PlanColumn, timeZone?: string): { key: S; value: S } {
    if (column.kind === "date" && column.time) {
      const day = dayKey(column, timeZone);
      return { key: day, value: day };
    }
    if (isTextual(column)) {
      const coalesced = cat(raw("COALESCE("), subject(column), raw(", '')"));
      if (column.caseSensitive) return { key: coalesced, value: coalesced };
      return { key: cat(raw("lower("), coalesced, raw(")")), value: cat(raw("MIN("), coalesced, raw(")")) };
    }
    return { key: ref(column), value: ref(column) };
  }

  /** The reducer over the column; with `when`, over the rows `when` keeps only. */
  function aggregate(column: PlanColumn, reducer: string, when?: Predicate): S {
    const only = (value: S): S => (when ? cat(raw("CASE WHEN "), predicate(when), raw(" THEN "), value, raw(" END")) : value);
    const col = only(ref(column));
    const nonBlank = isTextual(column) && !column.keepBlankText ? only(cat(raw("NULLIF("), subject(column), raw(", '')"))) : col;
    switch (reducer) {
      case "sum":
        // SQLite sums integers exactly, but a driver reads the result past 2^53 as a rounded double; text keeps every digit.
        if (!pg && column.numeric === "int8") return cat(raw("CAST(SUM("), col, raw(") AS TEXT)"));
        return cat(raw("SUM("), col, raw(")"));
      case "avg":
        return cat(raw("AVG("), col, raw(")"));
      case "min":
        return cat(raw("MIN("), nonBlank, raw(")"));
      case "max":
        return cat(raw("MAX("), nonBlank, raw(")"));
      default:
        return cat(raw("COUNT("), nonBlank, raw(")"));
    }
  }

  /** The cells of a pivot plan, key-major: alias `p${i}` of cell `i` reduces one aggregate over the rows of one key. */
  function pivotCells(plan: GroupsPlan): S[] {
    return (plan.pivot?.keys ?? []).flatMap(({ test }) => plan.aggregates.map(({ column, reducer }) => aggregate(column, reducer, test)));
  }

  return { orderBy, textForm, valueKey, aggregate, pivotCells };
}

/** The group keys, their count, the pivot page bound, and the set-values filter. */
function sqlGroups<S>({ raw, cat, ref, pg, group, subject, like }: SqlParts<S>, predicate: (p: Predicate) => S, textForm: (column: PlanColumn, timeZone?: string) => S) {
  /**
   * Keeps the rows whose group key is on the page CTE `pivotPage`. The page is contiguous in key order, so a range on the
   * key expression is exact; PostgreSQL has no MIN of a boolean, so a checkbox key tests membership. A range never matches NULL.
   */
  function pageBound(level: PlanColumn): S {
    const key = groupKey(level);
    const { name, key: k } = pivotPage;
    const onPage =
      level.kind === "checkbox"
        ? cat(key, raw(` IN (SELECT "${k}" FROM "${name}")`))
        : cat(key, raw(` >= (SELECT MIN("${k}") FROM "${name}") AND `), key, raw(` <= (SELECT MAX("${k}") FROM "${name}")`));
    return group(cat(group(onPage), raw(" OR "), group(cat(key, raw(` IS NULL AND EXISTS (SELECT 1 FROM "${name}" WHERE "${k}" IS NULL)`)))));
  }

  /** The group key of a column: the stored value, with `''` folded into NULL for text. A PostgreSQL timestamp keys by its millisecond, the precision of the key on the wire. */
  function groupKey(column: PlanColumn): S {
    if (pg && column.time && column.storage === "native") return cat(raw("date_trunc('milliseconds', "), ref(column), raw(")"));
    return isTextual(column) ? cat(raw("NULLIF("), subject(column), raw(", '')")) : ref(column);
  }

  /** Number of groups of a key over the matched rows: distinct keys, the empty key counted once. */
  function keyCount(key: S): S {
    return cat(raw("COUNT(DISTINCT "), key, raw(") + COALESCE(MAX(CASE WHEN "), key, raw(" IS NULL THEN 1 ELSE 0 END), 0)"));
  }

  /** The filter of a set-values request: the plan's filter plus the value query as an escaped substring match. */
  function valuesFilter(plan: ValuesPlan, timeZone?: string): S {
    const where = predicate(plan.where);
    if (plan.query === "") return where;
    return group(cat(where, raw(" AND "), like(textForm(plan.column, timeZone), "contains", plan.query, false)));
  }

  /** The exact text of a `time` key that compares back equal: microsecond UTC text of a PostgreSQL timestamp, the stored value elsewhere. */
  function keyText(column: PlanColumn): S {
    if (!pg || column.storage !== "native") return ref(column);
    return cat(raw("to_char("), ref(column), raw(`::timestamptz AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`));
  }

  return { valuesFilter, groupKey, keyCount, keyText, pageBound };
}

/** The SQL renderer of an adapter over the algebra `a`; `customHandlers` maps a custom operator id to its handler. */
export function createSqlRenderer<S>(a: SqlAlgebra<S>, customHandlers: ReadonlyMap<string, CustomHandler>) {
  const parts = sqlParts(a);
  const predicate = sqlPredicate(parts, a, customHandlers);
  const { orderBy, textForm, valueKey, aggregate, pivotCells } = sqlKeys(parts, predicate);
  const { valuesFilter, groupKey, keyCount, keyText, pageBound } = sqlGroups(parts, predicate, textForm);
  return { predicate, orderBy, textForm, valueKey, aggregate, like: parts.like, valuesFilter, groupKey, keyCount, keyText, pivotCells, pageBound, pivotPage };
}
