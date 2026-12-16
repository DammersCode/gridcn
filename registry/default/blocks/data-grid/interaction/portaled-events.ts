import { gridAttrSelector } from "../data-attributes";
import { closestGridRoot } from "./closest-grid-root";
import { isOwnEvent } from "./event-ownership";

const portaledPointerDowns = new WeakSet<Event>();
const portaledDetailEvents = new WeakSet<Event>();

/** True when a React handler sees an event from content portaled out of its element (a custom editor popup), whether or not it carries `data-grid-cell-editor`. */
export function isPortaledEvent(event: { currentTarget: Element; target: EventTarget | null }): boolean {
  return event.target instanceof Node && !event.currentTarget.contains(event.target);
}

/** True when a cell handler must leave the event alone: portaled out of the cell, inside a marked editor, or owned by a nested grid or a detail. */
export function isCellEditorEvent(event: { currentTarget: Element; target: EventTarget | null }): boolean {
  return (
    isPortaledEvent(event) ||
    (event.target instanceof Element && event.target.closest(gridAttrSelector("cellEditor")) !== null) ||
    isForeignEvent(event)
  );
}

/** True when an event from inside the handler's grid belongs to a grid nested in it or to the grid's detail element, also from a popup that detail content portaled out. */
export function isForeignEvent(event: { currentTarget: Element; target: EventTarget | null; nativeEvent?: Event | undefined }): boolean {
  const root = closestGridRoot(event.currentTarget);
  if (root === null) return false;
  return isPortaledEvent(event) ? event.nativeEvent !== undefined && portaledDetailEvents.has(event.nativeEvent) : !isOwnEvent(event, root);
}

/** Flags an event that React routed through a detail row from content portaled out of it; the DOM no longer links the two. */
export function markPortaledDetailEvent(event: { currentTarget: Element; target: EventTarget | null; nativeEvent: Event }): void {
  if (isPortaledEvent(event)) portaledDetailEvents.add(event.nativeEvent);
}

/** Flags a pointerdown that React routed through the grid root from portaled content, for document handlers that run before React. */
export function markPortaledPointerDown(event: { currentTarget: Element; target: EventTarget | null; nativeEvent: Event }): void {
  if (isPortaledEvent(event)) portaledPointerDowns.add(event.nativeEvent);
}

export function wasPortaledPointerDown(event: Event): boolean {
  return portaledPointerDowns.has(event);
}
