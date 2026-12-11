import type { CellErrorEntry } from "../store/types";
import type { GridBulkValidationError, StandardSchemaV1Result } from "../types";
import { toSafeText } from "../cell-types/safe-text";
import { isStandardSchema, resolveSchemaResult, runValidatePending, type CellValidate, type ValidateResult } from "./validate-cell";
import { validateContextsFor, type CellValidateContext } from "./validate-context";
import type { DataGridLabels } from "../labels";
import type { AnyColumnDef } from "../store/types";
import { at } from "../lib/typed";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

/** How many async cell validations can be in flight at once. A 10k-cell paste against a network-backed schema must not open 10k requests. */
export const VALIDATE_CONCURRENCY = 32;

/** A column's `validateMany`: one answer per cell of the write, in order; `null` accepts. */
export type ValidateMany = (cells: readonly { value: unknown; row: unknown }[]) => readonly (string | null)[];

const manyAnswers = new WeakMap<CellValidateContext, Map<unknown, string | null> | { thrown: unknown }>();
const manyWarned = new WeakSet<ValidateMany>();

/** Adds a once-per-write `validateMany` after `validate`. Beside a Standard Schema it is skipped, with one development warning. */
export function withValidateMany(validate: CellValidate, many: ValidateMany): CellValidate {
  if (isStandardSchema(validate)) {
    if (process.env.NODE_ENV !== "production" && !manyWarned.has(many)) {
      manyWarned.add(many);
      console.warn("[data-grid] validateMany is ignored on a column whose validate is a Standard Schema; move the rule into the schema or use a function validate.");
    }
    return validate;
  }
  return (value, row, ctx) => {
    const own = validate?.(value, row, ctx);
    if (own) return own;
    let answers = manyAnswers.get(ctx);
    if (!answers) {
      try {
        const out = many(ctx.batch);
        if (!Array.isArray(out) || out.length !== ctx.batch.length) throw new TypeError(`validateMany must return one answer per cell: expected ${ctx.batch.length}`);
        answers = new Map(ctx.batch.map((cell, i) => [cell.row, out[i] ?? null]));
      } catch (error) {
        answers = { thrown: error };
      }
      manyAnswers.set(ctx, answers);
    }
    if (!(answers instanceof Map)) throw answers.thrown;
    return answers.get(row) ?? null;
  };
}

/** One cell queued for validation: the validator to run plus the `(value, row)` it runs against. */
export type ValidateBatchItem = {
  validate: CellValidate;
  value: unknown;
  row: unknown;
  /** The function form's third argument; without it the validator sees no other rows. */
  ctx?: CellValidateContext | undefined;
};

/**
 * Runs `items`' validators and returns one {@link ValidateResult} per item, positionally.
 *
 * SYNC CONTRACT: when every validator resolves synchronously — no validator at all, the function
 * form, or a sync Standard Schema — this returns the result ARRAY directly, never a Promise. No
 * promise, no chunk bookkeeping, and no microtask is allocated on that path, so a sync-only bulk
 * batch keeps today's straight-line cost. Callers branch on `result instanceof Promise`.
 *
 * ASYNC CONTRACT: the first validator that hands back a Promise switches this to the async branch,
 * which finishes the remaining items with at most `concurrency` validations in flight. Validators
 * are INVOKED lazily, one per slot — probing every item up front would start every promise at once
 * and make the cap meaningless. Order of invocation stays the item order.
 *
 * A validator that throws (or a schema whose promise rejects) counts as a rejection for that cell,
 * so one bad cell never fails the batch.
 */
export function runValidateBatch(
  items: readonly ValidateBatchItem[],
  concurrency: number = VALIDATE_CONCURRENCY,
  signal?: AbortSignal,
): ValidateResult[] | Promise<ValidateResult[]> {
  const results = new Array<ValidateResult>(items.length);

  for (let i = 0; i < items.length; i++) {
    const item = at(items, i);
    const pending = runValidateOne(item);
    if (pending instanceof Promise) {
      return finishAsync(items, results, i, pending, Math.max(1, concurrency), signal);
    }
    results[i] = pending;
  }
  return results;
}

/** {@link runValidatePending} with a throwing validator downgraded to a plain rejection for that cell. */
function runValidateOne(item: ValidateBatchItem): ValidateResult | Promise<StandardSchemaV1Result<unknown>> {
  try {
    return runValidatePending(item.validate, item.value, item.row, item.ctx);
  } catch (error) {
    return { error: errorMessage(error), thrown: true };
  }
}

/** One cell's verdict, at once when its validator answers at once; a throw or a rejection is that cell's rejection. */
export function runValidateSettled(item: ValidateBatchItem): ValidateResult | Promise<ValidateResult> {
  const pending = runValidateOne(item);
  return pending instanceof Promise ? settle(pending) : pending;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : toSafeText(error);
}

/**
 * The async tail: `firstPending` (item `firstIndex`, already in flight) plus every item after it,
 * kept to `concurrency` simultaneous validations. Each slot pulls the next unstarted item, so a
 * long batch never has more than `concurrency` validators running even though invocation order and
 * the positional result mapping both stay exactly the sync path's.
 */
async function finishAsync(
  items: readonly ValidateBatchItem[],
  results: ValidateResult[],
  firstIndex: number,
  firstPending: Promise<StandardSchemaV1Result<unknown>>,
  concurrency: number,
  signal: AbortSignal | undefined,
): Promise<ValidateResult[]> {
  let next = firstIndex + 1;
  const slot = async (): Promise<void> => {
    // an aborted batch starts no more validators; the caller drops its results
    while (next < items.length && !signal?.aborted) {
      const index = next++;
      const item = at(items, index);
      const pending = runValidateOne(item);
      results[index] = pending instanceof Promise ? await settle(pending) : pending;
    }
  };
  // The first validation already in flight holds one of the slots.
  const firstSlot = async (): Promise<void> => {
    results[firstIndex] = await settle(firstPending);
    await slot();
  };

  const slots: Promise<void>[] = [firstSlot()];
  for (let i = 1; i < concurrency; i++) slots.push(slot());
  await Promise.all(slots);
  return results;
}

/** Awaits one schema promise into a {@link ValidateResult}; a rejected promise is that cell's rejection. */
async function settle(pending: Promise<StandardSchemaV1Result<unknown>>): Promise<ValidateResult> {
  try {
    return resolveSchemaResult(await pending);
  } catch (error) {
    return { error: errorMessage(error), thrown: true };
  }
}

/** One view-index cell a bulk path wants to write, before validation: the parsed value plus what validates it. */
export type BulkCandidate = {
  viewRowIndex: number;
  columnId: string;
  value: unknown;
  validate: CellValidate;
  /** The row the value is validated against — the function form's second argument. */
  row: unknown;
  /** The target row's stable id, so a held batch can re-resolve its position after a reorder. */
  rowId: string;
  /** A `validationMode: "warn"` column: a rejected value still commits and lands in `warnings`. */
  warn?: boolean | undefined;
};

/** One accepted cell, in `applyCellUpdates`' write shape. `value` is the validator's OUTPUT, so a transforming schema's result is what commits. */
export type BulkWrite = { viewRowIndex: number; columnId: string; value: unknown; rowId?: string | undefined };

/** The settled answer of {@link resolveBulkWrites}: the accepted writes plus every rejected cell (the `onValidationError` payload). */
export type BulkResolution = { writes: BulkWrite[]; rejected: GridBulkValidationError[]; warnings: CellErrorEntry[] };

/**
 * Validates `candidates` and splits them into accepted writes and rejected cells — the shared tail
 * of every view-index bulk path (paste, fill). One bad cell never fails the batch; the rejected
 * list is the payload for the consumer's `onValidationError` (the paths apply `writes` first and
 * fire the event with `rejected` only when it is non-empty).
 *
 * Returns the resolution directly when nothing was async, so a sync-only paste keeps its current
 * straight-line behavior; returns a Promise for it when at least one column's schema was async,
 * and the caller holds the batch until it resolves.
 */
export function resolveBulkWrites(candidates: readonly BulkCandidate[], grid?: { data: readonly unknown[]; columns: readonly AnyColumnDef[]; labels?: DataGridLabels | undefined }): BulkResolution | Promise<BulkResolution> {
  const contexts = grid && candidates.some((candidate) => typeof candidate.validate === "function") ? validateContextsFor(grid.data, grid.columns, candidates, grid.labels) : null;
  const results = runValidateBatch(contexts ? candidates.map((candidate) => ({ ...candidate, ctx: contexts.get(candidate.columnId) })) : candidates);
  if (results instanceof Promise) return results.then((resolved) => toResolution(candidates, resolved, true));
  return toResolution(candidates, results, false);
}

/**
 * `carryRowId` only on the async branch: a sync batch applies in the caller's own tick, where no
 * reorder can intervene, so its writes stay the exact `{ viewRowIndex, columnId, value }` shape they
 * have always had — the apply-time re-resolution is a held batch's concern alone.
 */
function toResolution(candidates: readonly BulkCandidate[], results: readonly ValidateResult[], carryRowId: boolean): BulkResolution {
  const writes: BulkWrite[] = [];
  const rejected: GridBulkValidationError[] = [];
  const warnings: CellErrorEntry[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const result = results[i];
    const candidate = at(candidates, i);
    if (result && "error" in result && candidate.warn && !result.thrown) {
      warnings.push({ rowId: candidate.rowId, columnId: candidate.columnId, message: result.error });
      const write: BulkWrite = { viewRowIndex: candidate.viewRowIndex, columnId: candidate.columnId, value: candidate.value };
      if (carryRowId) write.rowId = candidate.rowId;
      writes.push(write);
      continue;
    }
    if (!result || "error" in result) {
      if (result && "error" in result) rejected.push({ rowId: candidate.rowId, viewRowIndex: candidate.viewRowIndex, columnId: candidate.columnId, value: candidate.value, message: result.error });
      continue;
    }
    const write: BulkWrite = { viewRowIndex: candidate.viewRowIndex, columnId: candidate.columnId, value: result.value };
    if (carryRowId) write.rowId = candidate.rowId;
    writes.push(write);
  }
  return { writes, rejected, warnings };
}
