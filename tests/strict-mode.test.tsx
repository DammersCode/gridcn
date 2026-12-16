import { render } from "@testing-library/react";
import { useEffect } from "react";
import { expect, inject, it } from "vitest";
import "./strict-mode";

it("renders under StrictMode unless STRICT_MODE=0", () => {
  let mounts = 0;
  function Probe() {
    useEffect(() => {
      mounts++;
    }, []);
    return null;
  }
  render(<Probe />);
  expect(inject("strictMode")).toBe(process.env["STRICT_MODE"] !== "0");
  expect(mounts).toBe(inject("strictMode") ? 2 : 1);
});
