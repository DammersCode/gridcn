import { defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { DATE_DISPLAY_FORMAT, DATE_LOCALE, ROLE_CHOICES, type BenchmarkRow } from "../_lib/dataset";

export const benchmarkColumns = defineColumns<BenchmarkRow>()([
  { id: "id", header: "ID", accessorKey: "id", type: "text", width: 120 },
  { id: "name", header: "Name", accessorKey: "name", type: "text", width: 180 },
  { id: "email", header: "Email", accessorKey: "email", type: "text", width: 220 },
  { id: "age", header: "Age", accessorKey: "age", type: "number", options: { min: 18, max: 100 }, width: 80 },
  { id: "active", header: "Active", accessorKey: "active", type: "checkbox", width: 100 },
  { id: "role", header: "Role", accessorKey: "role", type: "select", options: { choices: ROLE_CHOICES }, width: 140 },
  {
    id: "joined",
    header: "Joined",
    accessorKey: "joined",
    type: "date",
    options: { displayFormat: DATE_DISPLAY_FORMAT, locale: DATE_LOCALE },
    width: 140,
  },
  { id: "score", header: "Score", accessorKey: "score", type: "number", options: { min: 0, max: 100, decimals: 1 }, width: 100, aggregate: "sum" },
] as const);
