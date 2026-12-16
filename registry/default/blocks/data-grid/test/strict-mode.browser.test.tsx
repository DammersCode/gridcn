import { useEffect } from "react";
import { expect, inject, it } from "vitest";
import { render } from "vitest-browser-react";
import "@/tests/strict-mode";

it("renders under StrictMode unless STRICT_MODE=0", async () => {
  let mounts = 0;
  function Probe() {
    useEffect(() => {
      mounts++;
    }, []);
    return null;
  }
  await render(<Probe />);
  expect(mounts).toBe(inject("strictMode") ? 2 : 1);
});
