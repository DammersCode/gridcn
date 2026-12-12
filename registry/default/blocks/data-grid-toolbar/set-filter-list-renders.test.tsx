import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SetFilterList, type SetFilterOption } from "./set-filter-list";

const checkRenders = vi.hoisted(() => ({ count: 0 }));

// a checked row draws a CheckIcon, so its commits count the re-renders of the checked rows
vi.mock("lucide-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("lucide-react")>();
  const { useOnCommit } = await import("@/registry/default/blocks/data-grid/test/commit-count.test-helper");
  return {
    ...actual,
    CheckIcon: (props: React.ComponentProps<typeof actual.CheckIcon>) => {
      useOnCommit(() => checkRenders.count++);
      return <actual.CheckIcon {...props} />;
    },
  };
});

afterEach(cleanup);

const options: SetFilterOption[] = Array.from({ length: 200 }, (_, i) => ({ key: `v${i}`, label: `Value ${i}`, count: 1 }));
const noop = () => {};

const list = (checked: ReadonlySet<string>) => <SetFilterList options={options} checked={checked} onToggle={noop} onEnter={noop} idPrefix="t" ariaLabel="Values" />;

describe("SetFilterList rendering", () => {
  it("re-renders only the rows whose checked state changes", async () => {
    const view = await render(list(new Set(["v0"])));
    checkRenders.count = 0;
    await view.rerender(list(new Set(["v0", "v1"])));
    expect(checkRenders.count).toBe(1);
  });
});

describe("SetFilterList counts", () => {
  it("formats an option count in the given locale", async () => {
    const counted = [{ key: "a", label: "A", count: 12345 }];
    const view = await render(<SetFilterList options={counted} checked={new Set()} onToggle={noop} onEnter={noop} idPrefix="c" ariaLabel="Values" locale="de-DE" />);
    expect(view.container.textContent).toContain("12.345");
  });
});
