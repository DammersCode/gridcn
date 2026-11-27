/**
 * Compile-time-only check: the add-on ships the `GridCellTypes` augmentation, so a `dateTime`
 * column infers its options and its value field. The tsc gate typechecks this file.
 */
import { defineColumns } from "../data-grid/data-grid";
import type { DateTimeOptions } from "./data-grid-date-time";

type Visit = { id: string; at: string | null; qty: number };

const berlin: DateTimeOptions = { timeZone: "Europe/Berlin", locale: "de-DE", displayFormat: { dateStyle: "short", timeStyle: "medium" }, labels: { placeholder: "jjjj-mm-tt hh:mm" } };

export const columns = defineColumns<Visit>()([
  { id: "at", header: "At", accessorKey: "at", type: "dateTime", options: berlin },
  { id: "plain", header: "Plain", accessorKey: "at", type: "dateTime" },
  // @ts-expect-error timeZone is a string
  { id: "zone", header: "Zone", accessorKey: "at", type: "dateTime", options: { timeZone: 1 } },
  // @ts-expect-error a dateTime column reads a string field
  { id: "qty", header: "Qty", accessorKey: "qty", type: "dateTime" },
]);
