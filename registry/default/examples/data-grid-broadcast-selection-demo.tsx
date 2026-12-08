"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DataGrid, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";
import { toPresenceEntries, useDataGridPresence, type PresenceHighlightEntry } from "@/registry/default/blocks/data-grid-presence/data-grid-presence";

type Task = { id: string; title: string; owner: string; status: string };

const columns = defineColumns<Task>()([
  { id: "title", header: "Task", accessorKey: "title", type: "text", width: 180, flex: 2 },
  { id: "owner", header: "Owner", accessorKey: "owner", type: "text", width: 110, flex: 1 },
  { id: "status", header: "Status", accessorKey: "status", type: "text", width: 100, flex: 1 },
] as const);

const columnIds: string[] = columns.map((column) => column.id);

const TASKS: Task[] = [
  ["Draft the release notes", "Mira", "Open"],
  ["Review the pricing page", "Jonas", "In review"],
  ["Fix the login redirect", "Aisha", "Open"],
  ["Plan the Q3 roadmap", "Mira", "Done"],
  ["Update the onboarding email", "Leo", "Open"],
  ["Audit the cookie banner", "Jonas", "In review"],
].map(([title, owner, status], i) => ({ id: `t${i + 1}`, title: title ?? "", owner: owner ?? "", status: status ?? "" }));

const YOU = { id: "you", color: "#2563eb", label: "You" };
const RELAY_DELAY_MS = 100;

/** Stand-in for the websocket room: it keeps one entry per user and hands every listener the snapshot. */
function createRelay() {
  const peers = new Map<string, PresenceHighlightEntry>();
  const listeners = new Set<(snapshot: PresenceHighlightEntry[]) => void>();
  return {
    send(message: { type: "selection"; entry: PresenceHighlightEntry } | { type: "leave"; id: string }): void {
      if (message.type === "leave") peers.delete(message.id);
      else peers.set(message.entry.id, message.entry);
      const snapshot = [...peers.values()];
      for (const listener of listeners) listener(snapshot);
    },
    subscribe(listener: (snapshot: PresenceHighlightEntry[]) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type Relay = ReturnType<typeof createRelay>;

function PeerGrid({ relay }: { relay: Relay }): ReactNode {
  const { plugin, setPresenceHighlights } = useDataGridPresence();
  const plugins = useMemo(() => [plugin], [plugin]);
  useEffect(() => relay.subscribe(setPresenceHighlights), [relay, setPresenceHighlights]);
  return <DataGrid aria-label="Tasks as a peer sees them" defaultData={TASKS} columns={columns} plugins={plugins} readOnly className="h-[200px]" />;
}

/** The local grid sends its selection through `toPresenceEntries` to a fake relay; the second grid shows it as a peer would. */
export default function DataGridBroadcastSelectionDemo(): ReactNode {
  const relay = useMemo(() => createRelay(), []);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [sent, setSent] = useState("Nothing sent yet.");

  useEffect(() => () => clearTimeout(timerRef.current), []);

  function send(message: Parameters<Relay["send"]>[0]) {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setSent(JSON.stringify(message.type === "leave" ? message : { type: "selection", ...message.entry }));
      relay.send(message);
    }, RELAY_DELAY_MS);
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <p className="m-0 text-sm text-muted-foreground">Select cells or a range in your grid. The peer grid below paints your selection.</p>
      <DataGrid
        aria-label="Your tasks"
        defaultData={TASKS}
        columns={columns}
        className="h-[200px]"
        onSelectionChange={(next, details) => {
          const [entry] = toPresenceEntries(next, details, { ...YOU, columnIds });
          send(entry ? { type: "selection", entry } : { type: "leave", id: YOU.id });
        }}
      />
      <code className="block truncate rounded-md bg-muted px-2 py-1 text-xs">sent: {sent}</code>
      <PeerGrid relay={relay} />
    </div>
  );
}
