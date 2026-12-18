"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { describeFilterOperators, withColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import type { LoggedQuery, QueryDemoRow } from "./data-grid-server-query-demo-db";

const columnDefs = defineColumns<QueryDemoRow>()([
  { id: "id", header: "Id", accessorKey: "id", type: "number", width: 60 },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 120, flex: 1 },
  { id: "model", header: "Model", accessorKey: "model", type: "text", width: 90 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 80 },
] as const);

type Demo = Awaited<ReturnType<typeof import("./data-grid-server-query-demo-db").createQueryDemo>>;

const loadDemo = (onQuery: (entry: LoggedQuery) => void) => import("./data-grid-server-query-demo-db").then(({ createQueryDemo }) => createQueryDemo(onQuery));

/**
 * A grid over an in-browser PostgreSQL that pages by keyset cursor: `paging: "cursor"` on the factory. Each block after the first reads the rows
 * after the cursor of the block before, and the route runs no count. The panel shows the statements of the last request.
 */
export default function DataGridCursorQueryDemo(): ReactNode {
  const [demo, setDemo] = useState<Demo | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const logRef = useRef<LoggedQuery[]>([]);
  const [last, setLast] = useState<LoggedQuery[]>([]);

  useEffect(() => {
    let cancelled = false;
    let opening: Promise<Demo> | null = null;
    // a microtask lets a StrictMode remount cancel this run before it opens a database
    queueMicrotask(() => {
      if (cancelled) return;
      opening = loadDemo((entry) => {
        logRef.current = [...logRef.current.slice(-1), entry];
        setLast(logRef.current);
      });
      opening.then(
        (ready) => {
          if (!cancelled) setDemo(ready);
        },
        (error: unknown) => {
          if (!cancelled) setFailure(error instanceof Error ? error.message : String(error));
        },
      );
    });
    return () => {
      cancelled = true;
      void opening?.then((ready) => ready.close(), () => {});
    };
  }, []);

  if (!demo) {
    return (
      <div role={failure === null ? undefined : "alert"} className="flex h-[420px] w-full items-center justify-center rounded-md border border-border text-sm text-muted-foreground">
        {failure === null ? "Starting the in-browser database…" : `The in-browser database did not start: ${failure}`}
      </div>
    );
  }
  return <CursorGrid demo={demo} last={last} />;
}

function CursorGrid({ demo, last }: { demo: Demo; last: LoggedQuery[] }): ReactNode {
  const columns = useMemo(() => withColumnMap(columnDefs, describeFilterOperators(demo.columns)), [demo.columns]);
  const server = useDataGridServerRows<QueryDemoRow, string>({
    mode: "scroll",
    getRowId: (row) => String(row.id),
    blockSize: 50,
    fetchRows: ({ signal, ...request }) => demo.cursorQuery.fetchRows(request, { signal }),
  });
  const loaded = server.providerProps.data.length - server.unloadedCount;

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        {server.totalRowCount === null ? `${loaded.toLocaleString("en-US")} rows so far, more available` : `${server.totalRowCount.toLocaleString("en-US")} rows, end of the list`}
        <span className={server.loading ? undefined : "invisible"}> · fetching…</span> · Scroll down or sort by Price: the next statement reads the rows after the cursor.
      </p>
      <div className="flex h-[300px] flex-col overflow-hidden rounded-md border border-border">
        <DataGridProvider {...server.providerProps} columns={columns} fetchFilterValues={({ columnId, query, filters, filterJoin, searchText, searchByWord }) => demo.cursorQuery.filterValues({ columnId, query, filters, filterJoin, searchText, searchByWord })} readOnly>
          <DataGridRoot aria-label="Car sales" className="min-h-0 flex-1 rounded-[inherit] border-none" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />} {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </DataGridProvider>
      </div>
      <div className="rounded-md border border-border bg-muted/40 p-3 text-xs">
        <p className="mb-1 font-medium text-foreground">Last statements</p>
        {last.length === 0 ? <p className="text-muted-foreground">None yet.</p> : null}
        {last.map((entry, index) => (
          <div key={index} className="mb-2 last:mb-0">
            <pre className="whitespace-pre-wrap break-all font-mono text-foreground">{entry.sql}</pre>
            <pre className="whitespace-pre-wrap break-all font-mono text-muted-foreground">params: {JSON.stringify(entry.params)}</pre>
          </div>
        ))}
      </div>
    </div>
  );
}

