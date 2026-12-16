import { beforeAll, inject } from "vitest";
import { server } from "vitest/browser";

// Imported late: the render-count helpers must install their devtools hook before react-dom loads.
beforeAll(async () => {
  const { configure } = await import("vitest-browser-react/pure");
  configure({ reactStrictMode: inject("strictMode") });
});

// WebKit goes back in history on a Backspace outside a text field, which closes the test page; the window bubble runs after every grid handler.
if (server.browser === "webkit") {
  window.addEventListener("keydown", (event) => {
    const target = event.target;
    const editable = target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea"));
    if (event.key === "Backspace" && !editable) event.preventDefault();
  });
}
