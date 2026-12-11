import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { buildDefaultLabels } from "@/registry/default/blocks/data-grid/label-defaults";
import { CheckStepTable } from "./import-dialog-steps";

afterEach(cleanup);

describe("CheckStepTable", () => {
  it("writes the refused row number in the grid locale", () => {
    render(<CheckStepTable refusals={[{ rowIndex: 1233 }]} more={0} columns={[]} locale="de-DE" labels={buildDefaultLabels("de-DE")} />);
    expect(screen.getByRole("cell", { name: "1.234" })).toBeTruthy();
  });
});
