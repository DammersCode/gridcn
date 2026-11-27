/** One case table for the client `filter.match` and the server-query SQL of a `time` column, so both keep the same rows. */
export const CASE_ZONE = "Europe/Berlin";

export const CASE_ROWS: readonly { id: number; at: string | null }[] = [
  { id: 1, at: "2026-03-28T22:59:59.999Z" },
  { id: 2, at: "2026-03-28T23:00:00.000Z" },
  { id: 3, at: "2026-03-29T01:30:00.000Z" },
  { id: 4, at: "2026-03-29T21:59:59.999Z" },
  { id: 5, at: "2026-03-29T22:00:00.000Z" },
  { id: 6, at: "2026-10-25T00:30:00.000Z" },
  { id: 7, at: "2026-10-25T01:30:00.000Z" },
  { id: 8, at: "2026-11-27T13:30:00.000Z" },
  { id: 9, at: null },
  { id: 10, at: "2026-11-27T13:30:00.123Z" },
];

const ALL = CASE_ROWS.map((row) => row.id);
const FILLED = CASE_ROWS.filter((row) => row.at !== null).map((row) => row.id);
const but = (...ids: number[]) => ALL.filter((id) => !ids.includes(id));

export type FilterCase = { operator: string; value?: string | string[]; ids: number[] };

export const FILTER_CASES: readonly FilterCase[] = [
  { operator: "equals", value: "2026-03-29", ids: [2, 3, 4] },
  { operator: "equals", value: " 2026-03-29 ", ids: [2, 3, 4] },
  { operator: "equals", value: "2026-10-25", ids: [6, 7] },
  { operator: "equals", value: "2026-11-27T13:30:00.000Z", ids: [8] },
  { operator: "equals", value: "2026-11-27T14:30:00+01:00", ids: [8] },
  { operator: "equals", value: "", ids: [9] },
  { operator: "equals", value: "next week", ids: [] },
  { operator: "notEquals", value: "2026-03-29", ids: but(2, 3, 4) },
  { operator: "notEquals", value: "2026-11-27T13:30:00.000Z", ids: but(8) },
  { operator: "notEquals", value: "", ids: FILLED },
  { operator: "notEquals", value: "next week", ids: ALL },
  { operator: "gt", value: "2026-03-29", ids: [5, 6, 7, 8, 10] },
  { operator: "gte", value: "2026-03-29", ids: [2, 3, 4, 5, 6, 7, 8, 10] },
  { operator: "lt", value: "2026-03-29", ids: [1] },
  { operator: "lte", value: "2026-03-29", ids: [1, 2, 3, 4] },
  { operator: "gt", value: "2026-11-27T13:30:00.000Z", ids: [10] },
  { operator: "gte", value: "2026-11-27T13:30:00.000Z", ids: [8, 10] },
  { operator: "lt", value: "2026-10-25T01:30:00.000Z", ids: [1, 2, 3, 4, 5, 6] },
  { operator: "lte", value: "2026-10-25T02:30:00+01:00", ids: [1, 2, 3, 4, 5, 6, 7] },
  { operator: "gt", value: "", ids: [] },
  { operator: "lt", value: "", ids: FILLED },
  { operator: "gt", value: "next week", ids: [] },
  { operator: "isBetween", value: ["2026-03-29", "2026-03-29"], ids: [2, 3, 4] },
  { operator: "isBetween", value: ["2026-03-29", ""], ids: [2, 3, 4, 5, 6, 7, 8, 10] },
  { operator: "isBetween", value: ["", "2026-03-29"], ids: [1, 2, 3, 4] },
  { operator: "isBetween", value: ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"], ids: [6, 7] },
  { operator: "isBetween", value: ["2026-10-25", "2026-11-27T13:30:00.000Z"], ids: [6, 7] },
  { operator: "isBetween", value: ["", ""], ids: FILLED },
  { operator: "isBetween", value: ["next week", ""], ids: [] },
  { operator: "isAnyOf", value: ["2026-03-29", "2026-11-27T13:30:00.123Z"], ids: [2, 3, 4, 10] },
  { operator: "isAnyOf", value: ["", "2026-10-25"], ids: [6, 7, 9] },
  { operator: "isAnyOf", value: ["2026-10-25T02:30:00+02:00"], ids: [6] },
  { operator: "isAnyOf", value: [], ids: [] },
  { operator: "isAnyOf", value: ["next week"], ids: [] },
  { operator: "isNoneOf", value: ["2026-03-29"], ids: but(2, 3, 4) },
  { operator: "isNoneOf", value: ["2026-03-29", ""], ids: but(2, 3, 4, 9) },
  { operator: "isNoneOf", value: ["2026-11-27T13:30:00.000Z"], ids: but(8) },
  { operator: "isNoneOf", value: [], ids: ALL },
  { operator: "isNoneOf", value: [""], ids: FILLED },
  { operator: "isNoneOf", value: ["next week"], ids: ALL },
  { operator: "empty", ids: [9] },
  { operator: "notEmpty", ids: FILLED },
];
