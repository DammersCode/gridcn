import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { frame, watchDom } from "@/registry/default/blocks/data-grid/test/frame-wait.test-helper";
import LazyDemo from "@/registry/default/examples/data-grid-lazy-demo";
import OpenEndedDemo from "@/registry/default/examples/data-grid-open-ended-demo";
import ServerFilterDemo from "@/registry/default/examples/data-grid-server-filter-demo";

// The suffix toggles `visibility`, not presence: removing it re-wraps the status line on narrow previews and shifts the grid.
const DEMOS = [
  ["lazy", <LazyDemo key="lazy" />],
  ["open-ended", <OpenEndedDemo key="open-ended" />],
  ["server-filter", <ServerFilterDemo key="server-filter" />],
] as const;

const suffix = () => [...document.querySelectorAll("span")].find((el) => el.textContent === " · fetching…");

describe("demo status line above the grid", () => {
  it.each(DEMOS)("%s demo keeps the fetching suffix in the layout", async (_name, demo) => {
    const fetch = watchDom(() => suffix()?.classList.contains("invisible") === false);
    try {
      await render(demo);
      // sample through the first fetch until it ends, then a few frames past it
      for (let i = 0; !fetch.seen() || !suffix()?.classList.contains("invisible"); i++) {
        expect(i, "the first fetch ends within 600 frames").toBeLessThan(600);
        expect(suffix()).toBeDefined();
        await frame();
      }
    } finally {
      fetch.stop();
    }
    for (let i = 0; i < 6; i++) {
      expect(suffix()).toBeDefined();
      await frame();
    }
  });
});
