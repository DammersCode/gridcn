import { afterEach, describe, expect, it } from "vitest";
import { isOwnEvent } from "./event-ownership";

function gridRoot(instanceId: string): HTMLElement {
  const root = document.createElement("div");
  root.setAttribute("role", "grid");
  root.setAttribute("data-grid-instance", instanceId);
  return root;
}

function child(parent: Element, attrs: Record<string, string> = {}): HTMLElement {
  const element = document.createElement("div");
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  parent.append(element);
  return element;
}

describe("isOwnEvent", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function host() {
    const root = gridRoot("host");
    document.body.append(root);
    return root;
  }

  it("owns a target inside its own root, and the root itself", () => {
    const root = host();
    const cell = child(root, { role: "gridcell" });
    expect(isOwnEvent({ target: cell }, root)).toBe(true);
    expect(isOwnEvent({ target: root }, root)).toBe(true);
  });

  it("owns a text node through its parent element", () => {
    const root = host();
    const text = document.createTextNode("Ada");
    child(root).append(text);
    expect(isOwnEvent({ target: text }, root)).toBe(true);
  });

  it("does not own a target inside a nested grid root", () => {
    const root = host();
    const nested = gridRoot("nested");
    child(root).append(nested);
    expect(isOwnEvent({ target: child(nested) }, root)).toBe(false);
    expect(isOwnEvent({ target: child(nested) }, nested)).toBe(true);
  });

  it("does not own a target inside its own detail element", () => {
    const root = host();
    const detail = child(root, { "data-grid-detail": "host" });
    const text = document.createTextNode("note");
    detail.append(text);
    expect(isOwnEvent({ target: child(detail) }, root)).toBe(false);
    expect(isOwnEvent({ target: detail }, root)).toBe(false);
    expect(isOwnEvent({ target: text }, root)).toBe(false);
  });

  it("owns a target inside another instance's detail only through that instance", () => {
    const root = host();
    const nested = gridRoot("nested");
    child(root).append(nested);
    const nestedDetail = child(nested, { "data-grid-detail": "nested" });
    expect(isOwnEvent({ target: child(nestedDetail) }, root)).toBe(false);
    expect(isOwnEvent({ target: child(nestedDetail) }, nested)).toBe(false);
    // a stray attribute with another id never hides the host's own content
    const stray = child(root, { "data-grid-detail": "other" });
    expect(isOwnEvent({ target: child(stray) }, root)).toBe(true);
  });

  it("does not own a target outside any root, a detached node, or a null target", () => {
    const root = host();
    expect(isOwnEvent({ target: child(document.body) }, root)).toBe(false);
    expect(isOwnEvent({ target: document.createElement("div") }, root)).toBe(false);
    expect(isOwnEvent({ target: null }, root)).toBe(false);
    expect(isOwnEvent({ target: child(root) }, null)).toBe(false);
  });

  it("lets an allowed key from its own detail through, also from a grid nested in it", () => {
    const root = host();
    const detail = child(root, { "data-grid-detail": "host" });
    const nested = gridRoot("nested");
    detail.append(nested);
    const allowedKeys = (event: { key: string }) => event.key === "Escape";
    expect(isOwnEvent({ target: child(detail), key: "Escape" }, root, { allowedKeys })).toBe(true);
    expect(isOwnEvent({ target: child(nested), key: "Escape" }, root, { allowedKeys })).toBe(true);
    expect(isOwnEvent({ target: child(detail), key: "Delete" }, root, { allowedKeys })).toBe(false);
  });

  it("keeps a nested grid's detail with the host's repeated instance id out of the host's allowed keys", () => {
    const root = host();
    const nested = gridRoot("host");
    child(root).append(nested);
    const nestedDetail = child(nested, { "data-grid-detail": "host" });
    const allowedKeys = () => true;
    expect(isOwnEvent({ target: child(nestedDetail) }, root, { allowedKeys })).toBe(false);
    expect(isOwnEvent({ target: child(nestedDetail) }, nested, { allowedKeys })).toBe(true);
    expect(isOwnEvent({ target: child(nested) }, root)).toBe(false);
  });

  it("finds the host's detail above a nested grid's detail that repeats its instance id", () => {
    const root = host();
    const detail = child(root, { "data-grid-detail": "host" });
    const nested = gridRoot("host");
    detail.append(nested);
    const nestedDetail = child(nested, { "data-grid-detail": "host" });
    expect(isOwnEvent({ target: child(nestedDetail), key: "Escape" }, root, { allowedKeys: (event) => event.key === "Escape" })).toBe(true);
  });

  it("owns a text node placed directly in a shadow root inside the grid", () => {
    const root = host();
    const shadow = child(root).attachShadow({ mode: "open" });
    const text = document.createTextNode("shadow");
    shadow.append(text);
    expect(isOwnEvent({ target: text }, root)).toBe(true);
  });

  it("never lets an allowed key from a nested grid outside its detail through", () => {
    const root = host();
    const nested = gridRoot("nested");
    child(root).append(nested);
    expect(isOwnEvent({ target: child(nested), key: "Escape" }, root, { allowedKeys: () => true })).toBe(false);
  });
});
