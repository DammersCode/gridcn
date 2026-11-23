import { GRID_ROLE_SELECTOR, gridAttrSelector } from "../data-attributes";

const GRID_ROOT_SELECTOR = `:is(${GRID_ROLE_SELECTOR})${gridAttrSelector("instance")}`;

/** The innermost element around `node` that matches `selector`, crossing shadow roots. */
export function closestComposed(node: Node | null, selector: string): Element | null {
  let element = node instanceof Element ? node : (node?.parentElement ?? null);
  while (element) {
    const found = element.closest(selector);
    if (found) return found;
    const root = element.getRootNode();
    element = root instanceof ShadowRoot ? root.host : null;
  }
  return null;
}

/** The innermost grid root around `node`, crossing shadow roots, so a nested grid's elements never count as its host's. */
export function closestGridRoot(node: Node | null): Element | null {
  return closestComposed(node, GRID_ROOT_SELECTOR);
}
