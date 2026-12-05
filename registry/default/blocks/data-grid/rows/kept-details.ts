import * as React from "react";
import type { ComponentType, ReactNode } from "react";
import type { RowGeometry } from "../virtualization/row-geometry";
import { at, fieldOf, getOrThrow } from "../lib/typed";

type ActivityComponent = ComponentType<{ mode: "visible" | "hidden"; children?: ReactNode | undefined }>;

// React 19.2 exports Activity as an element type symbol, so presence is the only check
const isActivity = (value: unknown): value is ActivityComponent => value !== undefined;

/** `Activity` of React 19.2; `undefined` on older 19.x, where a named import would not type-check. */
const activity = fieldOf(React, "Activity");
export const ReactActivity = isActivity(activity) ? activity : undefined;

/** The most that `keepDetailsMounted` keeps. */
export const MAX_KEPT_DETAILS = 50;

/** Detail row ids by recency, newest first, and the ids shown on the last render. */
export type Kept = { order: readonly string[]; shown: ReadonlySet<string> };

/** A detail that just came into view moves to the front; a hidden detail past `keep`, or whose row left the view, drops. */
export function nextKept(prev: Kept, shown: ReadonlySet<string>, keep: number, inView: (rowId: string) => boolean): Kept {
  const entered = [...shown].filter((id) => !prev.shown.has(id));
  const seen = new Set(entered);
  const order = [...entered];
  let hidden = 0;
  for (const id of prev.order) {
    if (seen.has(id) || !inView(id)) continue;
    seen.add(id);
    if (!shown.has(id) && ++hidden > keep) continue;
    order.push(id);
  }
  const same = order.length === prev.order.length && order.every((id, i) => id === prev.order[i]) && shown.size === prev.shown.size && [...shown].every((id) => prev.shown.has(id));
  return same ? prev : { order, shown };
}

/** The rows the body renders for details it keeps: the window rows plus the kept rows outside it, which parked rows render without their data row. */
export type KeptRows = { indices: readonly number[]; ids: readonly (string | undefined)[]; parked: ReadonlySet<number>; hidden: ReadonlySet<string> };

const keptByGrid = new WeakMap<object, Kept>();

/** Keeps the detail rows that left the window, or closed, mounted and hidden, so their content keeps its state. Null while `keepDetailsMounted` is off. */
export function keepDetails(grid: { getState: () => { keepDetailsMounted?: number | undefined } }, indices: readonly number[], ids: readonly (string | undefined)[], geometry: RowGeometry | null, rowOfId: ReadonlyMap<string, number>): KeptRows | null {
  const keep = ReactActivity === undefined ? 0 : Math.min(MAX_KEPT_DETAILS, Math.max(0, Math.floor(grid.getState().keepDetailsMounted ?? 0)));
  const shown = new Set<string>();
  for (let i = 0; keep > 0 && i < indices.length; i++) {
    const id = ids[i];
    if (id !== undefined && (geometry?.detailOf(at(indices, i)) ?? 0) > 0) shown.add(id);
  }
  const prev = keptByGrid.get(grid) ?? { order: [], shown: new Set<string>() };
  const next = nextKept(prev, shown, keep, (id) => rowOfId.has(id));
  keptByGrid.set(grid, next);
  if (keep === 0) return null;
  const present = new Set(indices);
  const extraIndices: number[] = [];
  const extraIds: string[] = [];
  const hidden = new Set<string>();
  for (const id of next.order) {
    if (shown.has(id)) continue;
    hidden.add(id);
    const row = getOrThrow(rowOfId, id);
    if (present.has(row)) continue;
    extraIndices.push(row);
    extraIds.push(id);
  }
  return { indices: [...indices, ...extraIndices], ids: [...ids, ...extraIds], parked: new Set(extraIndices), hidden };
}
