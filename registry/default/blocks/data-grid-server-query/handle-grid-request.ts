import { QueryError, statusForCode, type QueryErrorCode } from "./errors";
import { isRecord } from "./typed";

declare const process: { env: { NODE_ENV?: string | undefined } };

const warnedRefusals = new Set<string>();
const MAX_WARNED_REFUSALS = 50;

function warnRefusalOnce(code: string, body: unknown): void {
  const sent = isRecord(body) ? body["path"] : undefined;
  const path = Array.isArray(sent) ? sent.join(".") : "";
  const key = `${code} ${path}`;
  if (warnedRefusals.has(key) || warnedRefusals.size >= MAX_WARNED_REFUSALS) return;
  warnedRefusals.add(key);
  console.warn(`gridcn query layer: handleGridRequest answered ${code}${path ? ` at ${path}` : ""}. The client sees the code only; set onRequestError to log the cause.`);
}

/** What the `onRequestError` of {@link handleGridRequest} receives for an answer other than 200. */
export type GridRequestErrorContext = { request: Request; error: unknown; status: number; code: QueryErrorCode | "server-error" };

/** The options of `handleGridRequest`. */
export type HandleGridRequestOptions = {
  /** Most body bytes read before `JSON.parse`. Default: the `maxBodyBytes` of `run` (about 8.1 MiB for `selection`, 8 MiB for `save`), else 524288. */
  maxBodyBytes?: number | undefined;
  /**
   * Called before each answer other than 200, unless the request was aborted: `status` and `code` are the answer's,
   * and `error` is the thrown value (`undefined` for 413). The answer waits for a returned promise and stays the same;
   * a throw of the hook is logged. Replaces the `console.error` of a 500 and the development warning of a 4xx or 501.
   */
  onRequestError?: ((ctx: GridRequestErrorContext) => void | Promise<void>) | undefined;
};

type CallArgs<TContext> = [TContext] extends [never] ? [opts?: { signal?: AbortSignal | undefined }] : [opts: { signal?: AbortSignal | undefined; context: TContext }];

const DEFAULT_MAX_BODY_BYTES = 512 * 1024;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function readBody(req: Request, maxBytes: number): Promise<string | null> {
  const length = Number(req.headers.get("content-length"));
  if (Number.isFinite(length) && length > maxBytes) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Reads the JSON body with a byte cap, runs a query method, and answers JSON. A {@link QueryError} becomes a 4xx with its
 * code and no value; every other error becomes a 500 with no message, and `console.error` logs it on the server unless the
 * request was aborted or `onRequestError` is set. A 4xx or 501 prints a `console.warn` once per code and path in a development build, unless `onRequestError` is set.
 * `req.signal` reaches the query.
 *
 * @example
 * export const POST = (req: Request) => handleGridRequest(req, usersQuery.fetchRows);
 */
export async function handleGridRequest<TContext = never, TAnswer = unknown>(
  req: Request,
  run: (input: unknown, ...opts: CallArgs<TContext>) => PromiseLike<TAnswer>,
  ...opts: [TContext] extends [never] ? [opts?: HandleGridRequestOptions] : [opts: HandleGridRequestOptions & { context: TContext }]
): Promise<Response> {
  // both branches of the deferred conditional `opts` hold these options; TS cannot match them for a generic TContext
  const options = (opts[0] ?? {}) as HandleGridRequestOptions & { context?: TContext | undefined };
  const fail = async (status: number, code: GridRequestErrorContext["code"], error: unknown, body: unknown = { error: code }): Promise<Response> => {
    if (!req.signal.aborted) {
      if (options.onRequestError) {
        try {
          await options.onRequestError({ request: req, error, status, code });
        } catch (hookError) {
          console.error("gridcn query layer: handleGridRequest onRequestError threw:", hookError);
        }
      } else if (status === 500) console.error("gridcn query layer: handleGridRequest answered 500 server-error:", error);
      else if (typeof process !== "undefined" && process.env.NODE_ENV !== "production") warnRefusalOnce(code, body);
    }
    return json(status, body);
  };
  try {
    const ownCap = "maxBodyBytes" in run ? run.maxBodyBytes : undefined;
    const text = await readBody(req, options.maxBodyBytes ?? (typeof ownCap === "number" ? ownCap : DEFAULT_MAX_BODY_BYTES));
    if (text === null) return await fail(413, "payload-too-large", undefined);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error) {
      return await fail(400, "invalid-request", error);
    }
    const callOptions = { signal: req.signal, ...(options.context === undefined ? {} : { context: options.context }) };
    // `callOptions` is the one argument of `CallArgs<TContext>`, which TS cannot resolve for a generic TContext
    const answer = await (run as (input: unknown, opts: unknown) => PromiseLike<TAnswer>)(body, callOptions);
    return json(200, answer);
  } catch (error) {
    if (error instanceof QueryError) return fail(statusForCode(error.code), error.code, error, { error: error.code, path: error.path });
    return fail(500, "server-error", error);
  }
}
