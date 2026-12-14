import { afterEach, expect, it, vi } from "vitest";
import { renderHook } from "vitest-browser-react";
import { focusIsFree, pressedOutsideGrid, usePressedControl } from "./focus-is-free";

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

it.each([
  ["a button outside the grid keeps the focus", "outside", false],
  ["a button of the grid leaves it free", "inside", true],
  ["a removed button leaves it free", "removed", true],
] as const)("with the focus on the page after a press (Safari), %s", (_case, pressedId, free) => {
  document.body.innerHTML = `<div role="grid" tabindex="0" data-grid-instance="a"><div role="gridcell"><span id="anchor"></span><button id="inside"></button></div></div><button id="outside"></button>`;
  const removed = document.createElement("button");
  const pressed = pressedId === "removed" ? removed : document.getElementById(pressedId);
  expect(focusIsFree(document.getElementById("anchor"), pressed)).toBe(free);
});

it.each([
  ["a button in the grid's own detail is outside", "in-detail", true],
  ["a button in a nested grid is outside", "in-nested", true],
  ["a button in a cell of the grid is inside", "in-cell", false],
] as const)("%s", (_case, pressedId, outside) => {
  document.body.innerHTML =
    `<div role="grid" data-grid-instance="a"><div role="gridcell"><span id="anchor"></span><button id="in-cell"></button></div>` +
    `<div data-grid-detail="a"><button id="in-detail"></button><div role="grid" data-grid-instance="b"><button id="in-nested"></button></div></div></div>`;
  expect(pressedOutsideGrid(document.getElementById(pressedId), document.getElementById("anchor"))).toBe(outside);
});

it("records the pressed button outside an editor, forgets it on a key, and removes its listeners on unmount", async () => {
  document.body.innerHTML = `<button id="outside"></button><div data-grid-cell-editor=""><button id="day"></button></div>`;
  const add = vi.spyOn(document, "addEventListener");
  const remove = vi.spyOn(document, "removeEventListener");
  try {
    const { result, unmount } = await renderHook(() => usePressedControl());
    const press = (id: string) => document.getElementById(id)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    press("outside");
    expect(result.current.current?.id).toBe("outside");
    press("day");
    expect(result.current.current).toBeNull();
    press("outside");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(result.current.current).toBeNull();
    await unmount();
    const added = add.mock.calls.map(([type]) => type).filter((type) => type === "pointerdown" || type === "keydown");
    const removedTypes = remove.mock.calls.map(([type]) => type).filter((type) => type === "pointerdown" || type === "keydown");
    expect(removedTypes.sort()).toEqual(added.sort());
  } finally {
    add.mockRestore();
    remove.mockRestore();
  }
});
