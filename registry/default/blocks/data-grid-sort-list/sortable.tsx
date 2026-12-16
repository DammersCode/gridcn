"use client";

import type { ReactNode } from "react";
import { AutoScroller } from "@dnd-kit/dom";
import { DragDropProvider } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";

type DragData = Record<string, unknown>;

/** What one row of a {@link SortableList} renders with. */
export type SortableRow = { ref: (element: Element | null) => void; handleRef: (element: Element | null) => void; isDragSource: boolean };

type SortableListProps<T extends DragData> = {
  onDragStart: (source: T | undefined) => void;
  onDragOver?: ((source: T | undefined, target: T | undefined) => void) | undefined;
  onDragEnd: (source: T | undefined, target: T | undefined, canceled: boolean) => void;
  children: ReactNode;
};

/** One drag context: a drag never leaves its list. Imports nothing but React and @dnd-kit, so the lazy chunk takes no module of the grid. */
export function SortableList<T extends DragData>(props: SortableListProps<T>): ReactNode {
  const { onDragStart, onDragOver, onDragEnd, children } = props;
  return (
    <DragDropProvider<T>
      // The popover portals to body, so AutoScroller would scroll the page near a viewport edge.
      plugins={(defaults) => defaults.filter((plugin) => plugin !== AutoScroller)}
      onDragStart={(event) => onDragStart(event.operation.source?.data)}
      onDragOver={(event) => onDragOver?.(event.operation.source?.data, event.operation.target?.data)}
      onDragEnd={(event) => onDragEnd(event.operation.source?.data, event.operation.target?.data, event.canceled)}
    >
      {children}
    </DragDropProvider>
  );
}

type SortableProps<T extends DragData> = { id: string; index: number; data: T; children: (row: SortableRow) => ReactNode };

/** One row of a {@link SortableList}: pointer drag from its handle. */
export function Sortable<T extends DragData>(props: SortableProps<T>): ReactNode {
  const { id, index, data, children } = props;
  // No plugins: dnd-kit's optimistic DOM moves fight React's re-render after a drop; the keydown of the drag handle is the keyboard path.
  const { ref, handleRef, isDragSource } = useSortable<T>({ id, index, data, plugins: [] });
  return children({ ref, handleRef, isDragSource });
}
