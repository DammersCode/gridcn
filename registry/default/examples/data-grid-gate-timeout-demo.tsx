"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DataGridBody,
  DataGridHeader,
  DataGridProvider,
  DataGridRoot,
  defineColumns,
  useDataGridGatePending,
} from "@/registry/default/blocks/data-grid/data-grid";

type Ticket = { id: string; title: string; assignee: string };

const GATE_TIMEOUT_MS = 2_000;
const SERVER_DELAYS_MS = [600, 4_000] as const;

const tickets: Ticket[] = [
  { id: "T-101", title: "Login page shows a blank screen", assignee: "Priya Joshi" },
  { id: "T-102", title: "Export drops the last row", assignee: "Lukas Weber" },
  { id: "T-103", title: "Dark mode contrast on badges", assignee: "Mei Chen" },
  { id: "T-104", title: "Slow search on large projects", assignee: "Diego Reyes" },
];

const columns = defineColumns<Ticket>()([
  { id: "id", header: "Ticket", accessorKey: "id", type: "text", width: 90, readOnly: true },
  { id: "title", header: "Title", accessorKey: "title", type: "text", width: 240, flex: 1 },
  { id: "assignee", header: "Assignee", accessorKey: "assignee", type: "text", width: 140 },
] as const);

function PendingLabel(): ReactNode {
  const pending = useDataGridGatePending();
  return <p className="m-0 min-h-5 text-sm text-muted-foreground">{pending.has("onBeforeEditStart") ? "Asking the server for the lock..." : ""}</p>;
}

/** A slow `onBeforeEditStart` lock check: the signal stops the fake request, `gateTimeoutMs` ends the wait, and `useDataGridGatePending` shows it. */
export default function DataGridGateTimeoutDemo(): ReactNode {
  const [delayMs, setDelayMs] = useState<number>(SERVER_DELAYS_MS[0]);
  const [log, setLog] = useState<{ id: number; line: string }[]>([]);
  const nextLogId = useRef(0);
  const addLog = (line: string) => {
    const id = nextLogId.current++;
    setLog((prev) => [{ id, line }, ...prev].slice(0, 5));
  };

  const askForLock = (_cell: unknown, { signal }: { signal: AbortSignal }) =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), delayMs);
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    });

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">
        Double-click a title to edit it. The fast server grants the lock. The slow server runs past the {GATE_TIMEOUT_MS} ms timeout, and Escape cancels the wait.
      </p>
      <div role="group" aria-label="Server answer time" className="flex gap-2">
        {SERVER_DELAYS_MS.map((ms) => (
          <Button key={ms} type="button" size="xs" variant={delayMs === ms ? "default" : "outline"} aria-pressed={delayMs === ms} onClick={() => setDelayMs(ms)}>
            Server {ms} ms
          </Button>
        ))}
      </div>
      <DataGridProvider
        defaultData={tickets}
        columns={columns}
        onBeforeEditStart={askForLock}
        gateTimeoutMs={{ onBeforeEditStart: GATE_TIMEOUT_MS }}
        onGateAborted={({ gate, reason }) => addLog(`onGateAborted: ${gate}, "${reason}"`)}
      >
        <PendingLabel />
        <DataGridRoot aria-label="Tickets" className="h-[200px]">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
      <div role="log" aria-label="Aborted gates" className="min-h-12 rounded-md border border-border bg-muted p-2 text-xs text-muted-foreground">
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {log.length === 0 ? <li>No aborted gate yet.</li> : log.map(({ id, line }) => <li key={id}>{line}</li>)}
        </ul>
      </div>
    </div>
  );
}
