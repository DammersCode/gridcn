import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DateTimeEditor } from "../date-time-editor";

// The calendar chunk never loads, as with a lost connection.
vi.mock("../date-time-calendar", () => {
  throw new Error("chunk offline");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const props = { value: null, options: undefined, onChange: () => {}, commit: () => {}, cancel: () => {}, column: { id: "at", header: "Starts" }, pending: false } as unknown as Parameters<typeof DateTimeEditor>[0];
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

describe("dateTime editor when the calendar fails to load", () => {
  it("keeps the input and loads again on the next open", async () => {
    const report = vi.fn();
    vi.stubGlobal("reportError", report);
    const first = render(<DateTimeEditor {...props} />);
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    await settle();
    expect(document.querySelector("[data-grid-cell-editor] input")).not.toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    first.unmount();

    render(<DateTimeEditor {...props} />);
    await vi.waitFor(() => expect(report).toHaveBeenCalledTimes(2));
    await settle();
    expect(document.querySelector("[data-grid-cell-editor] input")).not.toBeNull();
  });
});
