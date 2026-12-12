/** Compile-time-only pins: `onCellKeyDown`, expansion modes and rule, scroll scaling, and the marker `isMixed` flag. */
import type {
  DataGridApi,
  DataGridKeyDownCtx,
  DataGridProps,
  ExpandedState,
  GridAction,
  MarkerCellRenderCtx,
} from "./data-grid";
import { defineColumns } from "./data-grid";
import {
  matchKeymap,
  scrollContentBy,
  type ExpandedRuleCtx,
} from "./data-grid-sdk";

type Row = { id: string; name: string; n: number };
const never = (x: never): never => x;

export const keyHook: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  onCellKeyDown: (ctx) => {
    ctx.cell?.row.name satisfies string | undefined;
    ctx.cell?.viewColumnIndex satisfies number | undefined;
    ctx.event satisfies KeyboardEvent;
    ctx.editing satisfies boolean;
    ctx.api satisfies DataGridApi<Row>;
    return ctx.action === "edit" ? false : undefined;
  },
};
export const keyWrongRow: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  // @ts-expect-error a hook typed for another row type is refused
  onCellKeyDown: (ctx: DataGridKeyDownCtx<{ zzz: number }>) =>
    ctx.cell?.row.zzz === 1,
};
export const keyString: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  // @ts-expect-error the hook returns a boolean or nothing
  onCellKeyDown: () => "stop",
};
export const keyAsync: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  // @ts-expect-error the veto must be sync
  onCellKeyDown: async () => false,
};
// a custom command with no GridActions merge reaches the hook by its own name
export const keyAction: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  onCellKeyDown: (ctx) => (ctx.action === "saveRow" ? false : undefined),
};
declare const isBuiltIn: (action: string) => action is GridAction;
export const keyActionOpen: Pick<DataGridProps<Row>, "onCellKeyDown"> = {
  onCellKeyDown: (ctx) => {
    if (ctx.action === null || isBuiltIn(ctx.action)) return;
    // @ts-expect-error a custom command name stays after every built-in
    never(ctx.action);
  },
};
export function matchCustom(event: KeyboardEvent) {
  return matchKeymap(event, { saveRow: ["mod+s"] }, false) === "saveRow";
}
declare const builtInOnly: (action: GridAction) => boolean;
export function matchBuiltInOnly(event: KeyboardEvent) {
  // @ts-expect-error include gets every keymap name, a custom command too
  return matchKeymap(event, { saveRow: ["mod+s"] }, false, builtInOnly);
}
// runShortcut runs a custom command by its own name, like its bound key
export function runCustom(api: DataGridApi<Row>) {
  api.runShortcut("saveRow");
  api.runShortcut("edit");
  "edit" satisfies Parameters<DataGridApi<Row>["runShortcut"]>[0];
}
export const columnKeyHook = defineColumns<Row>()([
  {
    id: "name",
    header: "Name",
    accessorKey: "name",
    onCellKeyDown: (ctx) => {
      ctx.cell?.row.n satisfies number | undefined;
      return false;
    },
  },
]);

export const modes: ExpandedState[] = [
  { mode: "depth", depth: 1, ids: [] },
  { mode: "rule", ids: ["a"] },
  { mode: "collapsed", ids: [] },
];
// @ts-expect-error depth mode needs a depth
export const depthMissing: ExpandedState = { mode: "depth", ids: [] };
// @ts-expect-error depth is a number
export const depthText: ExpandedState = { mode: "depth", depth: "1", ids: [] };
export const exhaustiveModes = (s: ExpandedState) => {
  switch (s.mode) {
    case "collapsed":
    case "expanded":
    case "rule":
      return 0;
    case "depth":
      return s.depth;
    default:
      return never(s);
  }
};
export const rule: Pick<DataGridProps<Row>, "isExpandedByDefault"> = {
  isExpandedByDefault: ({ row, level, rowId }) => {
    rowId satisfies string;
    return level === 1 || row?.n === 1;
  },
};
export const ruleString: Pick<DataGridProps<Row>, "isExpandedByDefault"> = {
  // @ts-expect-error the rule returns a boolean
  isExpandedByDefault: () => "yes",
};
export const ruleCtx = (ctx: ExpandedRuleCtx<Row>) => ctx.row?.name;

export const scaling: Pick<DataGridProps<Row>, "enableScrollScaling"> = {
  enableScrollScaling: false,
};
export const scalingText: Pick<DataGridProps<Row>, "enableScrollScaling"> = {
  // @ts-expect-error a boolean only
  enableScrollScaling: "off",
};
export const scroll = (el: HTMLElement) => {
  scrollContentBy(el, 40) satisfies boolean;
  // @ts-expect-error the delta is a number
  scrollContentBy(el, "40");
};

export const mixed = (ctx: MarkerCellRenderCtx) => ctx.isMixed && ctx.isChecked;
export const mixedInRenderer: Pick<DataGridProps<Row>, "renderMarker"> = {
  renderMarker: (ctx) => {
    ctx.isMixed satisfies boolean;
    return null;
  },
};
