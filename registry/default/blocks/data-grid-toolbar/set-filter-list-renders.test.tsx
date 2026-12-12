import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetFilterList, type SetFilterOption } from "./set-filter-list";

afterEach(cleanup);

const options: SetFilterOption[] = Array.from({ length: 200 }, (_, i) => ({ key: `v${i}`, label: `Value ${i}`, count: 1 }));
const noop = () => {};

const listOf = (list: SetFilterOption[], checked: ReadonlySet<string>) => <SetFilterList options={list} checked={checked} onToggle={noop} onEnter={noop} idPrefix="t" ariaLabel="Values" />;
const numbered: SetFilterOption[] = options.map((option, i) => ({ ...option, count: i }));

describe("SetFilterList rendering", () => {
  it("re-renders only the rows whose checked state changes", async () => {
    const view = await render(listOf(numbered, new Set(["v0"])));
    // every row formats its own count on each render, checked or not, so the formatted counts name the rendered rows
    const rendered = new Set<number>();
    const plainFormat = new Intl.NumberFormat("en-US").format;
    const formats = vi.spyOn(Intl.NumberFormat.prototype, "format", "get").mockReturnValue((count: number | bigint) => (rendered.add(Number(count)), plainFormat(count)));
    await view.rerender(listOf(numbered, new Set(["v0", "v1"])));
    formats.mockRestore();
    expect([...rendered]).toEqual([1]);
  });
});

describe("SetFilterList counts", () => {
  it("formats an option count in the given locale", async () => {
    const counted = [{ key: "a", label: "A", count: 12345 }];
    const view = await render(<SetFilterList options={counted} checked={new Set()} onToggle={noop} onEnter={noop} idPrefix="c" ariaLabel="Values" locale="de-DE" />);
    expect(view.container.textContent).toContain("12.345");
  });
});
