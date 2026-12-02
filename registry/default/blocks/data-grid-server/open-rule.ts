import { reportCallbackErrorOnce, type ExpandedRule, type ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { serverOpenTest } from "./tree-lists";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

export type OpenDefaults = { key: string; map: Map<string, boolean> };

/** The server open test of `expanded`; the recorded defaults hold while the mode and the depth stay. */
export function openTestOf(defaults: OpenDefaults, rule: ExpandedRule, expanded: ExpandedState) {
  const key = expanded.mode === "depth" ? `depth ${expanded.depth}` : expanded.mode;
  if (defaults.key !== key) {
    defaults.key = key;
    defaults.map = new Map();
  }
  return serverOpenTest(expanded, rule, defaults.map);
}

/** One rule function for the life of the hook: it calls the latest `isExpandedByDefault` that `adopt` took, and a throw or a promise keeps the row closed. */
export function isolatedRule(first: ExpandedRule | undefined): { rule: ExpandedRule; adopt: (next: ExpandedRule | undefined) => void } {
  const scope = {};
  let latest = first;
  let warned = false;
  const rule: ExpandedRule = (ctx) => {
    const rule = latest;
    if (!rule) return false;
    try {
      const open = rule(ctx) as unknown;
      if (process.env.NODE_ENV !== "production" && !warned && typeof (open as PromiseLike<unknown> | null)?.then === "function") {
        warned = true;
        console.warn("[data-grid-server] isExpandedByDefault returned a promise, so the row stays closed. Return true or false directly.");
      }
      return open === true;
    } catch (error) {
      reportCallbackErrorOnce(scope, "isExpandedByDefault", "isExpandedByDefault of useDataGridServerRows threw, so the row stays closed:", error);
      return false;
    }
  };
  return { rule, adopt: (next) => void (latest = next) };
}
