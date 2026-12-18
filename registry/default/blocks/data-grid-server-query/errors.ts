/** The `code` of a {@link QueryError}. */
export type QueryErrorCode =
  | "invalid-request"
  | "unknown-column"
  | "unknown-operator"
  | "operator-not-allowed"
  | "invalid-value"
  | "limit-exceeded"
  | "unsupported"
  | "unsupported-value"
  | "offset-too-deep"
  | "bad-cursor"
  | "payload-too-large";

/** Thrown for a request the query layer refuses. `path` holds field names and indices, plus the unknown key of an import row; `fix`, a fixed text, names the remedy in the message. */
export class QueryError extends Error {
  readonly code: QueryErrorCode;
  readonly path: readonly (string | number)[];
  readonly fix: string | undefined;
  constructor(code: QueryErrorCode, path: readonly (string | number)[] = [], fix?: string) {
    super(`${code}${path.length > 0 ? ` at ${path.join(".")}` : ""}${fix ? `: ${fix}` : ""}`);
    this.name = "QueryError";
    this.code = code;
    this.path = path;
    this.fix = fix;
  }
}

/** The HTTP status `handleGridRequest` answers for `code`. */
export function statusForCode(code: QueryErrorCode): number {
  if (code === "unsupported") return 501;
  if (code === "payload-too-large") return 413;
  return 400;
}
