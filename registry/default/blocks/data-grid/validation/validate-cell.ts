import type { StandardSchemaV1, StandardSchemaV1Issue, StandardSchemaV1Result } from "../types";
import { toSafeText } from "../cell-types/safe-text";
import { isThenable } from "../store/async-gate";
import type { CellValidateContext } from "./validate-context";

/** A column's resolved `validate` field: the sync function form or any Standard Schema for the value. */
export type CellValidate = ((value: unknown, row: unknown, ctx: CellValidateContext) => string | null) | StandardSchemaV1 | undefined;

/** The context of a validation that has no rows around it (a probe, a type check): no rows, only this cell. */
export const lonelyContext = (row: unknown, value: unknown): CellValidateContext => ({ rows: [], batch: [{ row, value }], valueOf: () => undefined });

/**
 * `error`: rejected, message to show; `thrown` marks a validator that threw, which blocks even an
 * `validationMode: "warn"` column. `value`: accepted — the value to COMMIT (a schema can transform it).
 */
export type ValidateResult = { error: string; thrown?: true | undefined } | { value: unknown };

/** `first`, then `then` when `first` passes. Beside a Standard Schema, `first` runs inside the schema and receives no row. */
export function composeValidate(first: (value: unknown, row: unknown, ctx?: CellValidateContext) => string | null, then: NonNullable<CellValidate>): CellValidate {
  if (!isStandardSchema(then)) return (value, row, ctx) => first(value, row, ctx) ?? then(value, row, ctx);
  const standard = then["~standard"];
  return {
    "~standard": {
      ...standard,
      validate: (value: unknown) => {
        const error = first(value, undefined);
        return error ? { issues: [{ message: error }] } : standard.validate(value);
      },
    },
  };
}

/** Structural detection per the spec — never `instanceof`, so any library's schema object qualifies. */
export function isStandardSchema(validate: unknown): validate is StandardSchemaV1 {
  return typeof validate === "object" && validate !== null && "~standard" in validate;
}

/** First issue's message; multiple issues join with "; ". Path (when present) prefixes as `a.b: message`. */
export function formatIssues(issues: readonly StandardSchemaV1Issue[]): string {
  return issues.map(formatIssue).join("; ");
}

function formatIssue(issue: StandardSchemaV1Issue): string {
  const { path, message } = issueParts(issue);
  return path ? `${path}: ${message}` : message;
}

/** One issue as text parts: `path` joins the keys with "." and is empty without a path. */
export function issueParts(issue: StandardSchemaV1Issue): { path: string; message: string } {
  const path = issue.path?.map((segment) => (typeof segment === "object" && segment !== null ? segment.key : segment)).join(".") ?? "";
  return { path, message: issue.message };
}

type IssueJoin = (issues: readonly { path: string; message: string }[]) => string;
const joinedSchemas = new WeakMap<StandardSchemaV1, { join: IssueJoin; bound: StandardSchemaV1 }>();

/** `validate`, with the issues of a Standard Schema joined into one message by `join`; any other validate as it is. */
export function withIssueJoin(validate: CellValidate, join: IssueJoin): CellValidate {
  if (!isStandardSchema(validate)) return validate;
  const cached = joinedSchemas.get(validate);
  if (cached?.join === join) return cached.bound;
  const standard = validate["~standard"];
  const joined = (result: StandardSchemaV1Result<unknown>): StandardSchemaV1Result<unknown> => (result.issues ? { issues: [{ message: join(result.issues.map(issueParts)) }] } : result);
  const bound: StandardSchemaV1 = {
    "~standard": {
      ...standard,
      validate: (value: unknown) => {
        const result = standard.validate(value);
        return isThenable<StandardSchemaV1Result<unknown>>(result) ? Promise.resolve(result).then(joined) : joined(result);
      },
    },
  };
  joinedSchemas.set(validate, { join, bound });
  return bound;
}

/** Turns one resolved (never a Promise) Standard Schema result into a {@link ValidateResult}. */
export function resolveSchemaResult(result: StandardSchemaV1Result<unknown>): ValidateResult {
  return result.issues ? { error: formatIssues(result.issues) } : { value: result.value };
}

/**
 * Runs `validate` (function form or Standard Schema) SYNCHRONOUSLY, for the store's `computeCommit`.
 * A schema whose `~standard.validate` returns a Promise cannot be awaited here, so the value passes
 * UNCHANGED, and its verdict and rejection are ignored. The write paths await a schema promise
 * before they commit (`runValidateSettled`, `runValidateBatch`). A validator that throws rejects
 * the value with the thrown message and `thrown: true`.
 */
export function runValidateSync(validate: CellValidate, value: unknown, row: unknown, ctx?: CellValidateContext): ValidateResult {
  let pending: ReturnType<typeof runValidatePending>;
  try {
    pending = runValidatePending(validate, value, row, ctx);
  } catch (error) {
    return { error: error instanceof Error ? error.message : toSafeText(error), thrown: true };
  }
  if (!(pending instanceof Promise)) return pending;
  void pending.catch(() => {});
  return { value };
}

/**
 * The one-cell primitive both the sync and the async bulk paths share: a {@link ValidateResult} when
 * `validate` resolves synchronously (function form, no validator, or a sync schema), or the schema's
 * own Promise when it does not. Returning the raw Promise — rather than always wrapping in one — is
 * what keeps a sync-only batch allocation-free: {@link runValidateBatch} only enters its async branch
 * when at least one cell actually hands back a Promise.
 */
export function runValidatePending(
  validate: CellValidate,
  value: unknown,
  row: unknown,
  ctx?: CellValidateContext,
): ValidateResult | Promise<StandardSchemaV1Result<unknown>> {
  if (!validate) return { value };
  if (!isStandardSchema(validate)) {
    const error = validate(value, row, ctx ?? lonelyContext(row, value));
    return error ? { error } : { value };
  }

  const result = validate["~standard"].validate(value) as StandardSchemaV1Result<unknown> | PromiseLike<StandardSchemaV1Result<unknown>>; // Standard Schema validate returns a result or a PromiseLike of one
  if (isThenable<StandardSchemaV1Result<unknown>>(result)) return Promise.resolve(result);
  return resolveSchemaResult(result);
}
