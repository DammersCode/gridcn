"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { DataGrid, defineColumns, type DataGridApi } from "@/registry/default/blocks/data-grid/data-grid";
import { DataGridPaginationBar } from "@/registry/default/blocks/data-grid-pagination/data-grid-pagination";
import { useDataGridServerRows } from "@/registry/default/blocks/data-grid-server/data-grid-server";
import { createRemoteServer } from "./fake-remote-server";

type Quote = { id: string; symbol: string; price: number };

const columns = defineColumns<Quote>()([
  { id: "symbol", header: "Symbol", accessorKey: "symbol", flex: 1 },
  { id: "price", header: "Price", accessorKey: "price", type: "number", width: 120, options: { decimals: 2 } },
] as const);

const SYMBOLS = ["ALDR", "BRGT", "CBLT", "DUNE", "ELMS", "FJRD", "GRNT", "HRBR", "IRIS", "JUNO", "KITE", "LYNX", "MOSS", "NOVA", "ONYX", "PIKE", "QUIL", "RAVN", "SAGE", "TIDE", "UMBR", "VALE"];
const QUOTES: Quote[] = SYMBOLS.map((symbol, i) => ({ id: symbol, symbol, price: 20 + ((i * 3797) % 180) + (i % 7) / 10 }));
const TICK_MS = 700;

/** The Go live with streaming step: a timer stands in for the WebSocket and pushes prices into the loaded page with `updateCells`. */
export default function DataGridLearnStreamingDemo(): ReactNode {
  const remote = useMemo(() => createRemoteServer({ rows: QUOTES }), []);
  const gridRef = useRef<DataGridApi<Quote>>(null);
  const [live, setLive] = useState(true);
  const server = useDataGridServerRows<Quote>({
    getRowId: (row) => row.symbol,
    fetchRows: async ({ spec, page, pageSize, signal }) => {
      const answer = await remote.fetchPage({ page, pageSize, sorts: spec.sorts, filters: spec.filters, search: spec.searchText, signal });
      return { rows: answer.rows, totalRowCount: answer.total };
    },
  });

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      const picked = SYMBOLS.filter((_, i) => (i + Date.now()) % 4 === 0);
      const message = remote.bumpNumbers(picked, "price", (price) => Math.max(1, Math.round((price + (Math.random() - 0.5) * 4) * 100) / 100));
      gridRef.current?.actions.updateCells(
        message.flatMap(({ rowId, changes }) => Object.entries(changes).map(([columnId, value]) => ({ rowId, columnId, value }))),
        { source: "stream" },
      );
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [live, remote]);

  return (
    <div className="flex w-full flex-col gap-2">
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={live} onCheckedChange={setLive} />
        Live prices
        <span className="text-muted-foreground">· a push skips symbols that are not on this page</span>
      </label>
      <DataGrid aria-label="Quotes" ref={gridRef} {...server.gridProps} columns={columns} className="h-[380px]" />
      <DataGridPaginationBar {...server.pager} />
    </div>
  );
}
