import type { DataChange } from "../types";
import { isColumnReadOnly } from "./compute";
import type { AnyColumnDef, DataGridStoreState } from "./types";

/** Why a write is refused: the grid is `readOnly`, or the server hook holds the rows of the previous spec. */
export const SERVER_HELD = "server-held" satisfies WriteRefusalReason;

export type WriteRefusalReason = "readOnly" | "server-held";


/** Sources only a user gesture writes; a server hold refuses them, while the sources of consumer writes pass. */
const HELD_GESTURE_SOURCES: ReadonlySet<DataChange<unknown>["source"]> = new Set(["paste", "fill", "cut", "delete", "replace", "row-operation", "history", "import"]);

/** Sources a read-only grid still takes: a server push and the revert of a refused save. */
const READ_ONLY_PASSING_SOURCES: ReadonlySet<DataChange<unknown>["source"]> = new Set(["stream", "rollback"]);

/** Refusal of a user gesture that carries no change source (an edit commit, a row action, a cell clear). */
export function gestureRefusal(s: Pick<DataGridStoreState, "readOnly" | "serverHeld">): WriteRefusalReason | null {
  if (s.readOnly) return "readOnly";
  return s.serverHeld ? SERVER_HELD : null;
}

/** Refusal of a write tagged with `source`: a push passes a read-only grid, and a hold refuses only gesture sources. */
export function sourceRefusal(s: Pick<DataGridStoreState, "readOnly" | "serverHeld">, source: DataChange<unknown>["source"]): WriteRefusalReason | null {
  if (s.readOnly && !READ_ONLY_PASSING_SOURCES.has(source)) return "readOnly";
  return s.serverHeld && HELD_GESTURE_SOURCES.has(source) ? SERVER_HELD : null;
}

/** Refusal of one cell: a push needs a write path only, every other source also needs a writable column. */
export function columnRefusal(s: object, column: AnyColumnDef, row: unknown, source: DataChange<unknown>["source"]): "readOnly" | null {
  const refused = source === "stream" ? !column.setValue && !column.accessorKey : isColumnReadOnly(column, row, s);
  return refused ? "readOnly" : null;
}
