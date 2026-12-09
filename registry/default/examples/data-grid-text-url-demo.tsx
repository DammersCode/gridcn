"use client";

import { useState, type ReactNode } from "react";
import { DataGridProvider, DataGridRoot, DataGridHeader, DataGridBody, defineColumns } from "@/registry/default/blocks/data-grid/data-grid";

type Page = { id: string; title: string; site: string | null; notes: string };

export const textUrlDemoColumns = defineColumns<Page>()([
  { id: "title", header: "Title", accessorKey: "title", type: "text", width: 140, flex: 1 },
  {
    id: "site",
    header: "Site",
    accessorKey: "site",
    type: "url",
    options: { label: (url) => url.replace(/^https?:\/\//, "") },
    width: 170,
  },
  {
    id: "notes",
    header: "Notes",
    accessorKey: "notes",
    type: "longText",
    options: { maxLength: 2000, placeholder: "Add a note" },
    width: 200,
    flex: 1,
  },
]);

const INITIAL: Page[] = [
  { id: "p1", title: "Home", site: "https://example.com", notes: "Hero text\nNew photo\nCheck the footer links" },
  { id: "p2", title: "Pricing", site: "https://example.com/pricing", notes: "Add the yearly plan" },
  { id: "p3", title: "Contact", site: "mailto:hello@example.com", notes: "" },
  { id: "p4", title: "Old campaign", site: "javascript:alert(1)", notes: "This value is not a safe link" },
];

/**
 * Press Enter on a Notes cell to open the textarea, and Shift+Enter in it for a line break. Press Alt+Enter on a Site cell to open the link. The javascript: value of Old campaign shows as plain text.
 */
export default function DataGridTextUrlDemo(): ReactNode {
  const [data, setData] = useState<readonly Page[]>(INITIAL);
  return (
    <div className="h-[220px] w-full overflow-hidden rounded-md border border-border">
      <DataGridProvider data={data} onDataChange={setData} columns={textUrlDemoColumns} getRowId={(row) => row.id}>
        <DataGridRoot aria-label="Pages" className="h-full rounded-none border-none">
          <DataGridHeader />
          <DataGridBody />
        </DataGridRoot>
      </DataGridProvider>
    </div>
  );
}
