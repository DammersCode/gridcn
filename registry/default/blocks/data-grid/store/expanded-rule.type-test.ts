import type { DataGridReadState } from "../plugin-types";

// @ts-expect-error the rule holder of the store is internal, so plugins and api.store readers do not see it
export type HiddenRule = DataGridReadState["expandedRule"];
