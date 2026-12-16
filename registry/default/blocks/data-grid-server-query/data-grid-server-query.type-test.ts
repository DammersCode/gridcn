import type { FetchFilterValues } from "@/registry/default/blocks/data-grid/data-grid";
import type { FetchAggregatesRequest } from "@/registry/default/blocks/data-grid-pinned-rows/data-grid-pinned-rows";
import type { ServerRowsPageRequest, ServerRowsRequest } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import type { ServerFetchAnswer } from "@/registry/default/blocks/data-grid-server/read-answer";
import { type ColumnMap, type GridQuery, type GridRequestErrorContext, type QueryErrorCode, type QueryLimits, type RowsAnswer, type WriteRefusalCode, QueryError, type WRITE_REFUSAL_MESSAGES, defineColumnMap, describeFilterOperators, handleGridRequest } from "./data-grid-server-query";

type Row = { id: number; name: string | null };
declare const plain: GridQuery<Row>;
declare const scoped: GridQuery<Row, { tenantId: number }>;

// the answer is what useDataGridServerRows reads, and the request it posts is what fetchRows takes
export const fetchRows = async ({ signal, ...request }: ServerRowsPageRequest): Promise<ServerFetchAnswer<Row>> => plain.fetchRows(request, { signal });

// a cursor factory's answer carries the cursor the grid sends back
declare const paged: GridQuery<Row, never, unknown, unknown, string>;
export const fetchCursorRows = async ({ signal, ...request }: ServerRowsRequest<string>): Promise<ServerFetchAnswer<Row, string>> => paged.fetchRows(request, { signal });
export const cursorAnswer: RowsAnswer<Row, string> = { rows: [], hasMore: true, nextCursor: "abc" };
// @ts-expect-error an offset factory answers no cursor
export const offsetAnswerWithCursor: RowsAnswer<Row> = { rows: [], nextCursor: "abc" };
// @ts-expect-error a cursor factory's cursor is a string
export const numberCursor: RowsAnswer<Row, string> = { rows: [], nextCursor: 1 };

export const fetchFilterValues: FetchFilterValues = async ({ signal, ...request }) => plain.filterValues(request, { signal });
export const fetchAggregates = async ({ signal, ...request }: FetchAggregatesRequest): Promise<Record<string, unknown>> => plain.aggregates(request, { signal });

export const noOptions = plain.fetchRows({});
export const withContext = scoped.fetchRows({}, { context: { tenantId: 1 }, signal: new AbortController().signal });
// @ts-expect-error a factory with rowScope needs context
export const missingContext = scoped.fetchRows({});
// @ts-expect-error a factory with rowScope needs context
export const missingContextWithSignal = scoped.fetchRows({}, { signal: new AbortController().signal });
// @ts-expect-error a factory without rowScope takes no context
export const unexpectedContext = plain.fetchRows({}, { context: { tenantId: 1 } });

export const route = (req: Request) => handleGridRequest(req, plain.fetchRows);
export const scopedRoute = (req: Request) => handleGridRequest(req, scoped.fetchRows, { context: { tenantId: 1 } });
// @ts-expect-error the route must pass the context the factory needs
export const scopedRouteWithoutContext = (req: Request) => handleGridRequest(req, scoped.fetchRows);
export const loggedRoute = (req: Request) =>
  handleGridRequest(req, plain.fetchRows, {
    onRequestError: ({ status, code }: GridRequestErrorContext) => void [status satisfies number, code satisfies QueryErrorCode | "server-error"],
  });
export const routeWithBodyCap = (req: Request) => handleGridRequest(req, plain.fetchRows, { maxBodyBytes: 1024 });
declare const thenableRun: (input: unknown) => PromiseLike<RowsAnswer<{ id: number }>>;
export const thenableRoute = (req: Request) => handleGridRequest(req, thenableRun);
export const inferredRoute = (req: Request) => handleGridRequest<never, Awaited<ReturnType<typeof plain.fetchRows>>>(req, plain.fetchRows);

export const columns: ColumnMap = defineColumnMap({ id: { type: "number", numeric: "int8", primaryKey: true }, name: { type: "text" } });
export const descriptor = describeFilterOperators(columns);
// @ts-expect-error an aggregate is one of sum, avg, min, max, count
export const unknownKind: ColumnMap = defineColumnMap({ id: { type: "number", numeric: "int8", primaryKey: true, aggregate: "median" } });
export const error = new QueryError("unknown-column", ["spec", 0]);
const narrowMap: ColumnMap<"id" | "name"> = defineColumnMap({ id: { type: "number", numeric: "int8", primaryKey: true }, name: { type: "text" } });
export const widenedMap: ColumnMap<string> = narrowMap;
// @ts-expect-error a map of any ids is not a map of the ids "id" and "name"
export const narrowedMap: ColumnMap<"id" | "name"> = columns;
// @ts-expect-error only defineColumnMap builds a ColumnMap
export const handMadeMap: ColumnMap = { byId: columns.byId, visible: columns.visible, tieBreaker: columns.tieBreaker };

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
// every refusal code has exactly one message
export const refusalMessagesCoverEveryCode: Equal<keyof typeof WRITE_REFUSAL_MESSAGES, WriteRefusalCode> = true;
export const wordLimit: QueryLimits = { maxSearchWords: 8 };
// @ts-expect-error maxSearchWords is a number
export const wordLimitText: QueryLimits = { maxSearchWords: "8" };
