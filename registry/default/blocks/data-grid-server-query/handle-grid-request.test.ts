// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { MAX_WRITE_REJECTIONS } from "@/registry/default/blocks/data-grid/store/write-ack";
import { type ValidatedChange, type WriteCounts, defineColumnMap } from "./data-grid-server-query";
import { DEFAULT_LIMITS, createGridQuery, type Predicate, type QueryExecutor } from "./data-grid-server-query-sdk";
import { QueryError } from "./errors";
import { handleGridRequest } from "./handle-grid-request";

const post = (bytes: number) => new Request("http://x/", { method: "POST", body: JSON.stringify({ pad: "x".repeat(bytes) }) });
const echo = async () => ({ ok: true });
const selectionLike = Object.assign(async () => ({ ok: true }), { maxBodyBytes: 8 * 1024 * 1024 });

describe("handleGridRequest body cap", () => {
  it("reads the run's own cap when the route passes none", async () => {
    expect((await handleGridRequest(post(600 * 1024), selectionLike)).status).toBe(200);
    expect((await handleGridRequest(post(600 * 1024), echo)).status).toBe(413);
  });

  it("lets the route's cap win over the run's", async () => {
    expect((await handleGridRequest(post(2048), selectionLike, { maxBodyBytes: 1024 })).status).toBe(413);
  });
});

const columns = defineColumnMap({
  id: { type: "number", numeric: "int8", primaryKey: true },
  name: { type: "text" },
  qty: { type: "number", numeric: "int2" },
  tenant: { type: "number", numeric: "int4", serverOnly: true },
});
const executor = { where: (plan: { where: Predicate }) => plan.where } as unknown as QueryExecutor<Predicate, unknown>;
const query = createGridQuery<Record<string, unknown>, { tenant: number }, Predicate>({ columns, executor, rowScope: (context) => ({ tenant: context.tenant }) });
const context = { tenant: 7 };
const saveRequest = (ops: unknown[]) => new Request("http://x/", { method: "POST", body: JSON.stringify({ ops, source: "edit" }) });
const update = (rowId: string, cells: [string, unknown][]) => ({ type: "update", rowId, row: {}, prev: {}, cells: cells.map(([columnId, value]) => ({ columnId, value, prev: null })) });
const counted = (counts: (change: ValidatedChange<Predicate>) => WriteCounts) => async (change: ValidatedChange<Predicate>) => counts(change);
const save = async (ops: unknown[], counts: (change: ValidatedChange<Predicate>) => WriteCounts) => {
  const response = await handleGridRequest(saveRequest(ops), query.save(counted(counts)), { context });
  return { status: response.status, body: await response.json() };
};
const notFound = (rowId: string) => ({ rowId, code: "not-found", message: "Not found" });

describe("handleGridRequest with save", () => {
  it("hands apply the validated change and the context, and accepts every matched write", async () => {
    let seen: { change: ValidatedChange<Predicate>; tenant: number | undefined } | undefined;
    const apply = async (change: ValidatedChange<Predicate>, opts: { context: { tenant: number } }) => {
      seen = { change, tenant: opts.context.tenant };
      return { updates: [1], deletes: [1n], moves: [1] };
    };
    const ops = [update("1", [["name", "Bo"]]), { type: "delete", rowId: "2" }, { type: "move", rowId: "3", beforeRowId: "1" }];
    const response = await handleGridRequest(saveRequest(ops), query.save(apply), { context });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ rejected: [] });
    expect(seen?.tenant).toBe(7);
    expect(seen?.change).toEqual(query.validateChange({ ops }, { context }));
  });

  it("refuses a write that matched no row as not-found, once per row id", async () => {
    const ops = [update("1", [["name", "Bo"]]), { type: "move", rowId: "1", afterRowId: "2" }, { type: "delete", rowId: "2" }];
    await expect(save(ops, () => ({ updates: [0], deletes: [0], moves: [0n] }))).resolves.toEqual({ status: 200, body: { rejected: [notFound("1"), notFound("2")] } });
  });

  it("refuses the whole row id when any of its writes matched no row", async () => {
    const ops = [update("1", [["name", "Bo"]]), { type: "move", rowId: "1", beforeRowId: "2" }];
    await expect(save(ops, () => ({ updates: [1], deletes: [], moves: [0] }))).resolves.toEqual({ status: 200, body: { rejected: [notFound("1")] } });
  });

  it("keeps the validation refusals of matched rows and replaces those of an unmatched row with not-found", async () => {
    const ops = [update("1", [["name", "Bo"], ["qty", "x"]]), update("2", [["name", "Al"]]), update("new-0", [["name", "Cy"]]), update("3", [["name", "Di"], ["qty", "y"]])];
    const { body } = await save(ops, () => ({ updates: [1, 0, 0], deletes: [], moves: [] }));
    expect(body.rejected).toEqual([
      { rowId: "1", columnId: "qty", code: "not-a-number", message: "Not a number" },
      { rowId: "new-0", code: "not-an-id", message: "Not a valid id" },
      notFound("2"),
      notFound("3"),
    ]);
  });

  it("answers limit-exceeded before apply runs when the answer could pass the grid's bound", async () => {
    const twoRefusals = Array.from({ length: MAX_WRITE_REJECTIONS / 2 - 1 }, (_, index) => update(String(index + 1), [["qty", "x"], ["qty", "y"]]));
    const clean = ["90001", "90002", "90003"].map((rowId) => update(rowId, [["name", "Bo"]]));
    const apply = vi.fn(async (change: ValidatedChange<Predicate>) => ({ updates: change.updates.map(() => 0), deletes: [], moves: [] }));
    const response = await handleGridRequest(saveRequest([...twoRefusals, ...clean]), query.save(apply), { context });
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 400, body: { error: "limit-exceeded", path: ["ops"] } });
    expect(apply).not.toHaveBeenCalled();
  });

  it("answers at most one entry per row once every row's refusals turn into not-found", async () => {
    const ops = Array.from({ length: MAX_WRITE_REJECTIONS }, (_, index) => update(String(index + 1), [["name", "Bo"], ["qty", "x"]]));
    const { status, body } = await save(ops, (change) => ({ updates: change.updates.map(() => 0), deletes: [], moves: [] }));
    expect(status).toBe(200);
    expect(body.rejected).toHaveLength(MAX_WRITE_REJECTIONS);
    expect(body.rejected.every((entry: { code: string }) => entry.code === "not-found")).toBe(true);
  });

  it("answers a server error for a sparse or undefined count", async () => {
    const one = [update("1", [["name", "Bo"]])];
    for (const updates of [new Array<number>(1), [undefined as unknown as number]]) {
      await expect(save(one, () => ({ updates, deletes: [], moves: [] }))).resolves.toEqual({ status: 500, body: { error: "server-error" } });
    }
  });

  it("answers a bare server error when apply throws or miscounts", async () => {
    const throwing = query.save(async () => {
      throw new Error("relation users_secret does not exist");
    });
    const response = await handleGridRequest(saveRequest([update("1", [["name", "Bo"]])]), throwing, { context });
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(JSON.stringify({ error: "server-error" }));
    await expect(save([update("1", [["name", "Bo"]])], () => ({ updates: [], deletes: [], moves: [] }))).resolves.toEqual({ status: 500, body: { error: "server-error" } });
    await expect(save([update("1", [["name", "Bo"]])], () => ({ updates: [-1], deletes: [], moves: [] }))).resolves.toEqual({ status: 500, body: { error: "server-error" } });
  });

  it("reads a save body up to maxChangeBytes, above the default cap of other requests", async () => {
    const run = query.save(async () => ({ updates: [], deletes: [], moves: [] }));
    expect(run.maxBodyBytes).toBe(DEFAULT_LIMITS.maxChangeBytes);
    const big = new Request("http://x/", { method: "POST", body: JSON.stringify({ ops: [], pad: "x".repeat(600 * 1024) }) });
    expect((await handleGridRequest(big, run, { context })).status).toBe(200);
    const capped = createGridQuery<Record<string, unknown>, never, Predicate>({ columns, executor, limits: { maxChangeBytes: 64 } });
    const response = await handleGridRequest(saveRequest([update("1", [["name", "x".repeat(100)]])]), capped.save(async () => ({ updates: [1], deletes: [], moves: [] })));
    expect(response.status).toBe(413);
  });
});

describe("handleGridRequest server log", () => {
  it("logs a thrown error on the server, keeps it out of the answer, and logs no refusal or aborted request", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const error = new TypeError("Transaction function cannot return a promise");
      const response = await handleGridRequest(post(8), async () => {
        throw error;
      });
      expect({ status: response.status, text: await response.text() }).toEqual({ status: 500, text: JSON.stringify({ error: "server-error" }) });
      expect(log.mock.calls).toEqual([["gridcn query layer: handleGridRequest answered 500 server-error:", error]]);
      log.mockClear();
      expect((await handleGridRequest(post(8), async () => Promise.reject(new QueryError("invalid-request")))).status).toBe(400);
      const aborted = new Request("http://x/", { method: "POST", body: "{}", signal: AbortSignal.abort() });
      expect((await handleGridRequest(aborted, async (_input, opts) => Promise.reject(opts?.signal?.reason))).status).toBe(500);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe("handleGridRequest onRequestError", () => {
  const failing = (error: unknown) => async () => Promise.reject(error);

  it("receives every non-200 answer with the request, the error, the status, and the code, and keeps the answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const onRequestError = vi.fn();
    const crash = new Error("db down");
    const refused = new QueryError("invalid-value", ["filters", 0]);
    const request = post(8);
    const server = await handleGridRequest(request, failing(crash), { onRequestError });
    expect(await server.json()).toEqual({ error: "server-error" });
    expect(onRequestError).toHaveBeenLastCalledWith({ request, error: crash, status: 500, code: "server-error" });
    const invalid = await handleGridRequest(post(8), failing(refused), { onRequestError });
    expect(await invalid.json()).toEqual({ error: "invalid-value", path: ["filters", 0] });
    expect(onRequestError).toHaveBeenLastCalledWith(expect.objectContaining({ error: refused, status: 400, code: "invalid-value" }));
    await handleGridRequest(new Request("http://x/", { method: "POST", body: "{" }), echo, { onRequestError });
    expect(onRequestError).toHaveBeenLastCalledWith(expect.objectContaining({ error: expect.any(SyntaxError), status: 400, code: "invalid-request" }));
    await handleGridRequest(post(2048), echo, { maxBodyBytes: 1024, onRequestError });
    expect(onRequestError).toHaveBeenLastCalledWith(expect.objectContaining({ error: undefined, status: 413, code: "payload-too-large" }));
    expect(onRequestError).toHaveBeenCalledTimes(4);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("is not called for a 200 or an aborted request", async () => {
    const onRequestError = vi.fn();
    expect((await handleGridRequest(post(8), echo, { onRequestError })).status).toBe(200);
    const aborted = new Request("http://x/", { method: "POST", body: "{}", signal: AbortSignal.abort() });
    await handleGridRequest(aborted, async (_input, opts) => Promise.reject(opts?.signal?.reason), { onRequestError });
    expect(onRequestError).not.toHaveBeenCalled();
  });

  it("awaits an async hook, and logs its throw without changing the answer", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let done = false;
    const release = Promise.withResolvers<void>();
    const slow = async () => {
      await release.promise;
      done = true;
    };
    let answered = false;
    const pending = handleGridRequest(post(8), failing(new Error("x")), { onRequestError: slow }).then(() => (answered = true));
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    expect(answered).toBe(false);
    release.resolve();
    await pending;
    expect(done).toBe(true);
    const hookError = new Error("logger down");
    const response = await handleGridRequest(post(8), failing(new Error("x")), {
      onRequestError: () => {
        throw hookError;
      },
    });
    expect({ status: response.status, body: await response.json() }).toEqual({ status: 500, body: { error: "server-error" } });
    expect(log.mock.calls).toEqual([["gridcn query layer: handleGridRequest onRequestError threw:", hookError]]);
    log.mockRestore();
  });
});

describe("handleGridRequest refusals", () => {
  it("warns once in development for a 4xx without onRequestError, and not with onRequestError", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refuse = async () => { throw new QueryError("unknown-column", ["spec", "sorts", 0]); };
    const req = () => new Request("http://x/", { method: "POST", body: "{}" });
    expect((await handleGridRequest(req(), refuse)).status).toBe(400);
    await handleGridRequest(req(), refuse);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/unknown-column at spec\.sorts\.0/);
    await handleGridRequest(req(), async () => { throw new QueryError("invalid-value", ["x"]); }, { onRequestError: () => {} });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("answers a refusal where there is no process global", async () => {
    vi.stubGlobal("process", undefined);
    try {
      const refuse = async () => { throw new QueryError("unknown-column", ["spec"]); };
      expect((await handleGridRequest(new Request("http://x/", { method: "POST", body: "{}" }), refuse)).status).toBe(400);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("warns again for the same code at another path", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refuse = (path: string) => async () => { throw new QueryError("invalid-value", [path]); };
    const req = () => new Request("http://x/", { method: "POST", body: "{}" });
    await handleGridRequest(req(), refuse("a"));
    await handleGridRequest(req(), refuse("b"));
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
