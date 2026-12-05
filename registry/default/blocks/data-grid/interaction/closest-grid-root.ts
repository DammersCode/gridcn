import { GRID_ROLE_SELECTOR, gridAttrSelector } from "../data-attributes";

const GRID_ROOT_SELECTOR = `:is(${GRID_ROLE_SELECTOR})${gridAttrSelector("instance")}`;

/** The innermost element around `node` that matches `selector`, crossing shadow roots. */
export function closestComposed(node: EventTarget | null, selector: string): Element | null {
  let current = node instanceof Node ? node : null;
  while (current) {
    // a text node directly under a shadow root has no parent element, only the root's host
    const element = current instanceof Element ? current : current.parentElement;
    const found = element?.closest(selector);
    if (found) return found;
    const root = current.getRootNode();
    current = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

/** The innermost grid root around `node`, crossing shadow roots, so a nested grid's elements never count as its host's. */
export function closestGridRoot(node: EventTarget | null): Element | null {
  return closestComposed(node, GRID_ROOT_SELECTOR);
}
