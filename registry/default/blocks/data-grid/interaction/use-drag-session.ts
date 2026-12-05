"use client";

import { useCallback, useEffect, useMemo, useRef, type RefObject } from "react";
import type { StoreApi } from "zustand/vanilla";
import type { ViewCoord } from "../types";
import type { DataGridStoreState } from "../store/types";
import type { DataGridActions } from "../store/action-types";
import type { InteractionLayout } from "./pointer-geometry";
import { beginDragSession, endDragSession, stepDragFrame, stopAutoScroll, type DragSession, type DragStart, type DragState } from "./drag-session";

type DragSessionOptions = {
  scrollRef: RefObject<HTMLElement | null>;
  layoutRef: RefObject<InteractionLayout>;
  storeApi: StoreApi<DataGridStoreState>;
  actions: DataGridActions;
};

/** The drag state of one grid in refs, so a drag re-renders only the selection subscribers. */
export function useDragSession({ scrollRef, layoutRef, storeApi, actions }: DragSessionOptions) {
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const pendingActiveClickRef = useRef<ViewCoord | null>(null);
  const linkPressRef = useRef<ViewCoord | null>(null);
  const resolvedByClickRef = useRef<ViewCoord | null>(null);
  const captureElementRef = useRef<Element | null>(null);
  // Self-scheduling rAF re-enters through a ref: a direct self-reference and a hoisted
  // declaration both bail the React Compiler (use-before-declare / PruneHoistedContexts).
  const dragFrameRef = useRef<(() => void) | null>(null);
  const documentListenersRef = useRef<(() => void) | null>(null);
  const session: DragSession = useMemo(
    () => ({ scrollRef, layoutRef, storeApi, actions, dragRef, rafRef, lastPointerRef, captureElementRef, documentListenersRef, dragFrameRef, pendingActiveClickRef, linkPressRef, resolvedByClickRef }),
    [scrollRef, layoutRef, storeApi, actions],
  );
  const stopAutoScrollLoop = useCallback(() => stopAutoScroll(session), [session]);
  const runDragFrame = useCallback(() => stepDragFrame(session), [session]);
  useEffect(() => {
    dragFrameRef.current = runDragFrame;
  }, [runDragFrame]);
  const endDrag = useCallback(() => endDragSession(session), [session]);
  const beginDrag = useCallback((start: DragStart) => beginDragSession(session, start, { runDragFrame, endDrag }), [session, runDragFrame, endDrag]);
  // safety net: tear down a still-active drag's listeners/rAF if the component unmounts mid-drag
  useEffect(() => () => documentListenersRef.current?.(), []);
  return { session, beginDrag, endDrag, stopAutoScrollLoop };
}
