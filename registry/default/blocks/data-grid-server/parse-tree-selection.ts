import type { ServerSpec } from "@/registry/default/blocks/data-grid/data-grid";
import { MAX_PARENT_ID_LENGTH } from "./parent-id-limit";
import { type ParseServerSpecOptions, ServerSpecError, parseServerSpec } from "./parse-server-spec";
import { isRecord } from "@/registry/default/blocks/data-grid/data-grid-sdk-shared";

/** Most ids the four lists of a tree selection hold together: the grid's cap on check decisions. */
const MAX_TREE_SELECTION_IDS = 100_000;

const LISTS = ["checkedIds", "uncheckedIds", "exactIds", "mixedIds"] as const satisfies readonly (keyof ParsedTreeSelection)[];

/** A tree selection that {@link parseTreeSelection} read. Each list holds row ids; see `DataGridSelectedRows` for their meaning. */
export type ParsedTreeSelection = { checkedIds: string[]; uncheckedIds: string[]; exactIds: string[]; mixedIds: string[]; all: boolean; spec: ServerSpec };

function rowId(value: unknown, path: string): string {
  if (typeof value !== "string" || value === "") throw new ServerSpecError(path, "must be a non-empty string");
  if (value.length > MAX_PARENT_ID_LENGTH) throw new ServerSpecError(path, `is longer than ${MAX_PARENT_ID_LENGTH}`);
  return value;
}

/** The spec checked by {@link parseServerSpec}, its error paths under `selection.spec`. */
function specOf(value: unknown, options: ParseServerSpecOptions) {
  try {
    return parseServerSpec(value, options);
  } catch (error) {
    if (!(error instanceof ServerSpecError)) throw error;
    const path = error.path === "spec" ? "selection.spec" : `selection.spec.${error.path}`;
    throw new ServerSpecError(path, error.message.slice(error.path.length + 2));
  }
}

/**
 * Reads the `selection` of a request whose selection is in mode `"tree"`, or throws {@link ServerSpecError}. `all` is a boolean;
 * each id is a non-empty string of at most 1,024 characters; the four id lists hold at most 100,000 ids together; `spec` passes
 * {@link parseServerSpec} with `options`. Evaluate the selection in your own handler, and pass the ids to your query as parameters.
 * It applies no `rowScope`: give the walk the tenant filter of the top-level query.
 *
 * @example
 * const { all, checkedIds, uncheckedIds, exactIds, mixedIds, spec } = parseTreeSelection(body, { columns: ["name", "size"] });
 */
export function parseTreeSelection(input: unknown, options: ParseServerSpecOptions): ParsedTreeSelection {
  const selection = isRecord(input) ? input["selection"] : undefined;
  if (!isRecord(selection)) throw new ServerSpecError("selection", "must be an object");
  if (selection["mode"] !== "tree") throw new ServerSpecError("selection.mode", 'must be "tree"');
  const all = selection["all"];
  if (typeof all !== "boolean") throw new ServerSpecError("selection.all", "must be a boolean");
  let total = 0;
  for (const name of LISTS) {
    const list: unknown = selection[name];
    if (!Array.isArray(list)) throw new ServerSpecError(`selection.${name}`, "must be an array");
    total += list.length;
  }
  if (total > MAX_TREE_SELECTION_IDS) throw new ServerSpecError("selection", `holds more than ${MAX_TREE_SELECTION_IDS} ids`);
  const listOf = (name: (typeof LISTS)[number]) => {
    const list: unknown = selection[name];
    return Array.isArray(list) ? list.map((id: unknown, index) => rowId(id, `selection.${name}[${index}]`)) : [];
  };
  return { all, checkedIds: listOf("checkedIds"), uncheckedIds: listOf("uncheckedIds"), exactIds: listOf("exactIds"), mixedIds: listOf("mixedIds"), spec: specOf(selection["spec"], options) };
}
