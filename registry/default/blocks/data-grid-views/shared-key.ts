import { useEffect } from "react";
import { warnDevOnce } from "@/registry/default/blocks/data-grid/data-grid-sdk";
// file-local declaration, so the literal below typechecks in consumers without @types/node
declare const process: { env: { NODE_ENV?: string | undefined } };

const mounted = new Map<string, Map<symbol, string>>();

/** Warns once per key in development when mounted grids with other columns share one `localStorage` key of the built-in storage. */
export function useWarnSharedViewsKey(key: string | undefined, columnIds: string): void {
  useEffect(() => {
    if (key === undefined || process.env.NODE_ENV === "production") return;
    const token = Symbol(key);
    const instances = mounted.get(key) ?? new Map<symbol, string>();
    mounted.set(key, instances);
    instances.set(token, columnIds);
    if (new Set(instances.values()).size > 1) {
      warnDevOnce(`two mounted grids with other columns share the views storage key "${key}", so each loads and overwrites the views of the other; pass each grid its own \`storage\` key`, "[data-grid-views]");
    }
    return () => {
      instances.delete(token);
      if (instances.size === 0) mounted.delete(key);
    };
  }, [key, columnIds]);
}
