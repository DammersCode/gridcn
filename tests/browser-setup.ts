import { beforeAll } from "vitest";

// Imported late: the render-count helpers must install their devtools hook before react-dom loads.
beforeAll(async () => {
  const { configure } = await import("vitest-browser-react/pure");
  configure({ reactStrictMode: import.meta.env.STRICT_MODE });
});
