/**
 * Compile-time-only check: the add-on ships the `GridCellTypes` augmentation, so a `dateTime`
 * column infers its options and its value field. The tsc gate typechecks this file.
 */
import { defineColumns } from "../data-grid/data-grid";
import type { DateTimeOptions } from "./data-grid-date-time";

type Visit = { id: string; at: string | null; seen: Date | null; qty: number };

const berlin: DateTimeOptions = { timeZone: "Europe/Berlin", locale: "de-DE", displayFormat: { dateStyle: "short", timeStyle: "medium" }, labels: { placeholder: "jjjj-mm-tt hh:mm" } };

export const columns = defineColumns<Visit>()([
  { id: "at", header: "At", accessorKey: "at", type: "dateTime", options: berlin },
  { id: "plain", header: "Plain", accessorKey: "at", type: "dateTime" },
  { id: "seen", header: "Seen", accessorKey: "seen", type: "dateTime", options: { valueType: "date" } },
  // @ts-expect-error valueType is "string" or "date"
  { id: "bad", header: "Bad", accessorKey: "seen", type: "dateTime", options: { valueType: "number" } },
  // @ts-expect-error timeZone is a string
  { id: "zone", header: "Zone", accessorKey: "at", type: "dateTime", options: { timeZone: 1 } },
  // @ts-expect-error a dateTime column reads a string field
  { id: "qty", header: "Qty", accessorKey: "qty", type: "dateTime" },
]);

export const bounds: DateTimeOptions = { min: "2024-01-01", max: "2024-12-31T23:59" };
// @ts-expect-error min is text, not a Date
export const minDate: DateTimeOptions = { min: new Date() };
// @ts-expect-error max is text, not a number
export const maxNumber: DateTimeOptions = { max: 0 };
export const boundedColumn = defineColumns<Visit>()([{ id: "at", header: "At", accessorKey: "at", type: "dateTime", options: { min: "2024-01-01" } }]);
