import { isolatedExpandedRule, type ExpandedRule, type ExpandedState } from "@/registry/default/blocks/data-grid/data-grid-sdk";
import { serverOpenTest } from "./tree-lists";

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

/** One rule function for the life of the hook: it calls the latest `isExpandedByDefault` that `adopt` took. */
export function isolatedRule(first: ExpandedRule | undefined): { rule: ExpandedRule; adopt: (next: ExpandedRule | undefined) => void } {
  let latest = first;
  const rule = isolatedExpandedRule(() => latest, {}, (message) => console.warn(`[data-grid-server] ${message}`));
  return { rule, adopt: (next) => void (latest = next) };
}
