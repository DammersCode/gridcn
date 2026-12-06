import type { BenchCell, BenchmarkKind, Capability, GridDriver } from "./driver";
import { animate, createRandom, type StepTools } from "./sampler";

export type StepCtx = StepTools & { driver: GridDriver; signal: AbortSignal };

export type BenchmarkStep = {
  id: string;
  name: string;
  kind: BenchmarkKind;
  needs: readonly Capability[];
  /** The step reads the grid and writes nothing, so its own check proves the work, such as the size of an export. */
  readsOnly?: true;
  run(ctx: StepCtx): Promise<void>;
};

export function maxScroll(el: HTMLElement): { top: number; left: number } {
  return { top: el.scrollHeight - el.clientHeight, left: el.scrollWidth - el.clientWidth };
}

export const wheel = (pxPerFrame: number, ms: number) => ({ driver, signal }: StepCtx) =>
  animate(signal, ms, () => {
    driver.scrollEl.scrollTop += pxPerFrame;
  });

/** Keeps the scroll going after a one-shot update, so the step's fps covers the grid after the change too. */
export const afterwards = (ctx: StepCtx) => wheel(400, 300)(ctx);

export const horizontal = ({ driver, signal }: StepCtx) =>
  animate(signal, 2000, (progress) => {
    const t = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
    driver.scrollEl.scrollLeft = maxScroll(driver.scrollEl).left * t;
  });

export const diagonal = ({ driver, signal }: StepCtx) =>
  animate(signal, 1500, (progress) => {
    driver.scrollEl.scrollTop += 200;
    driver.scrollEl.scrollLeft = maxScroll(driver.scrollEl).left * Math.abs(Math.sin(progress * Math.PI * 2));
  });

export const randomJumps = ({ driver, signal }: StepCtx) => {
  const random = createRandom(1);
  return animate(signal, 1500, () => {
    driver.scrollEl.scrollTop = maxScroll(driver.scrollEl).top * random();
  });
};

export function viewportRowIds(driver: GridDriver): string[] {
  const height = driver.rowHeight();
  const first = Math.floor(driver.scrollEl.scrollTop / height);
  const count = Math.ceil(driver.scrollEl.clientHeight / height);
  const ids: string[] = [];
  for (let index = first; index < first + count; index++) {
    const row = driver.rowAt(index);
    if (row) ids.push(row.id);
  }
  return ids;
}

/** One new value per visible editable cell, taken from the row half the data away; plus the old values to restore. */
export function viewportEdits(driver: GridDriver): { next: BenchCell[]; restore: BenchCell[] } {
  const height = driver.rowHeight();
  const first = Math.floor(driver.scrollEl.scrollTop / height);
  const count = Math.ceil(driver.scrollEl.clientHeight / height);
  const total = driver.rowCount();
  const next: BenchCell[] = [];
  const restore: BenchCell[] = [];
  for (let index = first; index < first + count; index++) {
    const row = driver.rowAt(index);
    const source = driver.rowAt((index + Math.floor(total / 2)) % total);
    if (!row || !source) continue;
    for (const columnId of ["name", "email", "age", "score"] as const) {
      next.push({ rowId: row.id, columnId, value: source[columnId] });
      restore.push({ rowId: row.id, columnId, value: row[columnId] });
    }
  }
  return { next, restore };
}

