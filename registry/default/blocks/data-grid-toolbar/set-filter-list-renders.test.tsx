import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SetFilterList, type SetFilterOption } from "./set-filter-list";

afterEach(cleanup);

const options: SetFilterOption[] = Array.from({ length: 200 }, (_, i) => ({ key: `v${i}`, label: `Value ${i}`, count: 1 }));
const noop = () => {};

const listOf = (list: SetFilterOption[], checked: ReadonlySet<string>) => <SetFilterList options={list} checked={checked} onToggle={noop} onEnter={noop} idPrefix="t" ariaLabel="Values" />;
const numbered: SetFilterOption[] = options.map((option, i) => ({ ...option, count: i }));

describe("SetFilterList rendering", () => {
  it("re-renders only the rows whose checked state changes", async () => {
    // a row formats its own count when it renders, so the formatted counts name the rendered rows
    const rendered = new Set<number>();
    const format = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, "format")!;
    Object.defineProperty(Intl.NumberFormat.prototype, "format", {
      configurable: true,
      get(this: Intl.NumberFormat) {
        const bound: (count: number) => string = format.get!.call(this);
        return (count: number) => (rendered.add(count), bound(count));
      },
    });
    try {
      const view = await render(listOf(numbered, new Set(["v0"])));
      expect(rendered.size).toBeGreaterThan(1);
      rendered.clear();
      await view.rerender(listOf(numbered, new Set(["v0", "v1"])));
      expect(view.container.querySelectorAll('[aria-selected="true"]')).toHaveLength(2);
      // aria-selected proves the changed row updated; under the compiler it reuses its count, so only other rows are checked
      expect([...rendered].filter((count) => count !== 1)).toEqual([]);
    } finally {
      Object.defineProperty(Intl.NumberFormat.prototype, "format", format);
    }
  });
});

describe("SetFilterList counts", () => {
  it("formats an option count in the given locale", async () => {
    const counted = [{ key: "a", label: "A", count: 12345 }];
    const view = await render(<SetFilterList options={counted} checked={new Set()} onToggle={noop} onEnter={noop} idPrefix="c" ariaLabel="Values" locale="de-DE" />);
    expect(view.container.textContent).toContain("12.345");
  });
});
