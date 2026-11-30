import { afterEach, expect, it } from "vitest";
import { focusIsFree } from "./focus-is-free";

afterEach(() => {
  document.body.replaceChildren();
});

it("leaves the focus in an editor popup of another grid, which the closed popup does not own", () => {
  document.body.innerHTML = `<div role="grid" tabindex="0"><div role="gridcell"><span id="anchor"></span></div></div><div data-grid-cell-editor=""><input id="other"></div>`;
  document.getElementById("other")!.focus();
  expect(focusIsFree(document.getElementById("anchor"))).toBe(false);
});

it("takes the focus from its own grid while the grid is a treegrid", () => {
  document.body.innerHTML = `<div role="treegrid" tabindex="0"><div role="gridcell"><span id="anchor"></span></div></div>`;
  document.querySelector<HTMLElement>('[role="treegrid"]')!.focus();
  expect(focusIsFree(document.getElementById("anchor"))).toBe(true);
});

it("takes the focus from the page, its own grid, and its own cell", () => {
  document.body.innerHTML = `<div role="grid" tabindex="0"><div role="gridcell" tabindex="-1"><span id="anchor"></span></div></div>`;
  const anchor = document.getElementById("anchor");
  expect(focusIsFree(anchor)).toBe(true);
  document.querySelector<HTMLElement>('[role="grid"]')!.focus();
  expect(focusIsFree(anchor)).toBe(true);
  document.querySelector<HTMLElement>('[role="gridcell"]')!.focus();
  expect(focusIsFree(anchor)).toBe(true);
});
