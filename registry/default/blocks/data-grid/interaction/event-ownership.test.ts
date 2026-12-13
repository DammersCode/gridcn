import { afterEach, describe, expect, it } from "vitest";
import { keepsFocusOutsideGrid } from "../cell";
import { cellControls, fromInteractiveContent, isOwnEvent } from "./event-ownership";
import { isForeignEvent, markPortaledDetailEvent } from "./portaled-events";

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

  it.each(["data-grid-error-state", "data-grid-empty-state", "data-grid-loading-state"])("does not own a control inside its own %s, but a nested grid there owns its own", (attr) => {
    const root = host();
    const state = child(root, { [attr]: "" });
    expect(isOwnEvent({ target: child(state, { role: "button" }) }, root)).toBe(false);
    const nested = gridRoot("nested");
    state.append(nested);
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

  it("owns a text node placed directly in a shadow root inside the grid", () => {
    const root = host();
    const shadow = child(root).attachShadow({ mode: "open" });
    const text = document.createTextNode("shadow");
    shadow.append(text);
    expect(isOwnEvent({ target: text }, root)).toBe(true);
  });
});

describe("events portaled out of a detail", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("are foreign to the host once the detail row marked them, and other portaled events stay with the host", () => {
    const root = gridRoot("host");
    const detail = child(root, { "data-grid-detail": "host" });
    const popup = child(document.body);
    document.body.append(root);
    const marked = new Event("keydown");
    markPortaledDetailEvent({ currentTarget: detail, target: popup, nativeEvent: marked });
    expect(isForeignEvent({ currentTarget: root, target: popup, nativeEvent: marked })).toBe(true);
    expect(isForeignEvent({ currentTarget: root, target: popup, nativeEvent: new Event("keydown") })).toBe(false);
    const inside = new Event("keydown");
    markPortaledDetailEvent({ currentTarget: detail, target: child(detail), nativeEvent: inside });
    expect(isForeignEvent({ currentTarget: root, target: child(root), nativeEvent: inside })).toBe(false);
  });
});

describe("keepsFocusOutsideGrid", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  function focusable(parent: Element, tag = "button"): HTMLElement {
    const element = document.createElement(tag);
    parent.append(element);
    return element;
  }

  it("keeps focus in the grid's detail and in a nested grid, and takes it from the grid itself", () => {
    const root = gridRoot("host");
    document.body.append(root);
    const cell = child(root, { role: "gridcell" });
    const nested = gridRoot("nested");
    child(root).append(nested);
    const inDetail = focusable(child(root, { "data-grid-detail": "host" }));
    inDetail.focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(true);
    focusable(child(nested, { role: "gridcell" })).focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(true);
    root.tabIndex = -1;
    root.focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(false);
  });

  it("keeps focus in a text field outside every grid, never in another grid or on a button", () => {
    const root = gridRoot("host");
    const sibling = gridRoot("sibling");
    document.body.append(root, sibling);
    const cell = child(root, { role: "gridcell" });
    focusable(document.body, "input").focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(true);
    focusable(document.body).focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(false);
    focusable(sibling, "input").focus();
    expect(keepsFocusOutsideGrid(cell)).toBe(false);
  });
});

describe("fromInteractiveContent", () => {
  const pressOn = (attrs: Record<string, string>) => {
    const cell = document.createElement("div");
    cell.setAttribute("role", "gridcell");
    return fromInteractiveContent({ target: child(cell, attrs), currentTarget: cell });
  };

  it("counts focusable widget roles and data-grid-control as controls, and leaves display-only roles and the marker checkbox to the grid", () => {
    expect(pressOn({ role: "checkbox", tabindex: "0" })).toBe(true);
    expect(pressOn({ role: "switch", tabindex: "-1" })).toBe(true);
    expect(pressOn({ "data-grid-control": "" })).toBe(true);
    expect(pressOn({ role: "checkbox", "data-grid-checkbox": "" })).toBe(false);
    expect(pressOn({ role: "switch" })).toBe(false);
    expect(pressOn({ role: "checkbox", tabindex: "-1", "data-grid-marker-checkbox": "" })).toBe(false);
    expect(pressOn({ role: "img", tabindex: "0" })).toBe(false);
  });
});

describe("cellControls", () => {
  it("lists the cell's own enabled controls in order, without the group, tree, and detail toggles, the url link, or a nested cell's controls", () => {
    const cell = child(document.createElement("div"), { role: "gridcell" });
    const control = (parent: Element, tag: string, attrs: Record<string, string> = {}) => {
      const element = document.createElement(tag);
      for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
      parent.append(element);
      return element;
    };
    control(cell, "button", { "data-grid-group-toggle": "" });
    control(cell, "button", { "data-grid-tree-toggle": "" });
    control(cell, "button", { "data-grid-detail-toggle": "" });
    const link = control(cell, "a", { href: "#a" });
    control(cell, "button", { disabled: "" });
    const input = control(cell, "input");
    control(child(cell, { role: "gridcell" }), "button");
    control(cell, "a", { href: "#b", "data-grid-cell-link": "" });
    expect(cellControls(cell)).toEqual([link, input]);
  });

  it("adds a tabindex element inside a data-grid-control wrapper, and leaves out a nested grid's controls", () => {
    const grid = child(document.createElement("div"), { role: "grid", "data-grid-instance": "outer" });
    const cell = child(grid, { role: "gridcell" });
    const wrapper = child(cell, { "data-grid-control": "" });
    const inner = child(wrapper, { tabindex: "-1" });
    const nested = child(child(cell, { role: "treegrid", "data-grid-instance": "inner" }), { role: "columnheader" });
    nested.append(document.createElement("button"));
    expect(cellControls(cell)).toEqual([wrapper, inner]);
  });
});
