"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DataGridBody, DataGridHeader, DataGridProvider, DataGridRoot, defineColumns, useDataGridSelectedRows } from "@/registry/default/blocks/data-grid/data-grid";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { describeFilterOperators, withColumnMap } from "@/registry/default/blocks/data-grid-server-query/data-grid-server-query";
import { DataGridStatusBar } from "@/registry/default/blocks/data-grid-status-bar/data-grid-status-bar";
import { DataGridHeaderFilter } from "@/registry/default/blocks/data-grid-toolbar/data-grid-toolbar";
import type { LoggedQuery, QueryDemoRow } from "./data-grid-server-query-demo-db";

const columnDefs = defineColumns<QueryDemoRow>()([
  { id: "id", header: "Id", accessorKey: "id", type: "number", width: 60 },
  { id: "customer", header: "Customer", accessorKey: "customer", type: "text", width: 120, flex: 1 },
  { id: "region", header: "Region", accessorKey: "region", type: "select", width: 90 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 80 },
] as const);

type Demo = Awaited<ReturnType<typeof import("./data-grid-server-query-demo-db").createQueryDemo>>;

const loadDemo = (onQuery: (entry: LoggedQuery) => void) => import("./data-grid-server-query-demo-db").then(({ createQueryDemo }) => createQueryDemo(onQuery));

/**
 * A grid over an in-browser PostgreSQL with checkbox selection. "Ask the route" posts the `useDataGridSelectedRows()` value to `query.selection`,
 * which answers the count and the first ids of the selection, also for rows the grid never loaded.
 */
export default function DataGridSelectionQueryDemo(): ReactNode {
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
  return <SelectionGrid demo={demo} last={last} />;
}

function SelectionGrid({ demo, last }: { demo: Demo; last: LoggedQuery[] }): ReactNode {
  const columns = useMemo(() => withColumnMap(columnDefs, describeFilterOperators(demo.columns)), [demo.columns]);
  const server = useDataGridServerRows<QueryDemoRow>({
    mode: "scroll",
    getRowId: (row) => String(row.id),
    blockSize: 50,
    fetchRows: ({ signal, ...request }) => demo.query.fetchRows(request, { signal }),
  });

  return (
    <div className="flex w-full flex-col gap-2">
      <DataGridProvider
        {...server.providerProps}
        columns={columns}
        fetchFilterValues={({ columnId, query, filters, filterJoin, searchText, searchByWord }) => demo.query.filterValues({ columnId, query, filters, filterJoin, searchText, searchByWord })}
        readOnly
        rowMarkers="checkbox"
        checkedRowsLifetime="across-filters"
      >
        <p className="m-0 text-sm text-muted-foreground">
          Check a few rows, or filter a column and check the header checkbox to select every matching row. Then ask the route which rows the selection holds.
        </p>
        <div className="flex h-[300px] flex-col overflow-hidden rounded-md border border-border">
          <DataGridRoot aria-label="Car sales" className="min-h-0 flex-1 rounded-[inherit] border-none" renderHeaderFilter={(ctx) => <DataGridHeaderFilter {...ctx} />} {...server.rootProps}>
            <DataGridHeader />
            <DataGridBody />
          </DataGridRoot>
        </div>
        <DataGridStatusBar />
        <SelectionAnswer demo={demo} />
      </DataGridProvider>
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

function SelectionAnswer({ demo }: { demo: Demo }): ReactNode {
  const selection = useDataGridSelectedRows();
  const [answer, setAnswer] = useState<string | null>(null);

  async function ask() {
    // The body crosses the wire as JSON, and the route reads it as untrusted input.
    const body: unknown = JSON.parse(JSON.stringify({ selection, include: "ids", start: 0, end: 10 }));
    try {
      setAnswer(JSON.stringify(await demo.query.selection(body)));
    } catch (error) {
      setAnswer(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button type="button" variant="outline" size="sm" onClick={() => void ask()}>
        Ask the route
      </Button>
      <code role="status" aria-label="Route answer" className="min-w-0 flex-1 break-all text-xs text-muted-foreground">
        {answer ?? `selection mode: ${selection.mode}`}
      </code>
    </div>
  );
}
