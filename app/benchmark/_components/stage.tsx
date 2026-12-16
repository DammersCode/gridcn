"use client";

import { useCallback, type ReactNode } from "react";
import { useStore } from "zustand";
import { benchStore, registerDriver } from "../_lib/bench-store";
import type { GridDriver } from "../_lib/driver";
import { stageKey } from "../_lib/runner";
import GridcnStage from "../_grids/gridcn-stage";

/** The one grid the run drives; it changes only between groups of steps. */
export function Stage(): ReactNode {
  const stage = useStore(benchStore, (state) => state.stage);
  const onDriver = useCallback((driver: GridDriver | null) => registerDriver(stage, driver), [stage]);
  return (
    <div className="h-150 w-full max-w-190 shrink-0" data-benchmark-stage>
      <GridcnStage key={stageKey(stage)} kind={stage.kind} rows={stage.rows} onDriver={onDriver} />
    </div>
  );
}
