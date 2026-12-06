"use client";

import dynamic from "next/dynamic";
import { useCallback, type ReactNode } from "react";
import { useStore } from "zustand";
import { benchStore, registerDriver } from "../_lib/bench-store";
import type { GridDriver } from "../_lib/driver";
import { stageKey } from "../_lib/runner";
import GridcnStage from "../_grids/gridcn-stage";

const loading = () => <p className="p-4 text-sm text-muted-foreground">Loading the grid…</p>;
// Each other grid loads its library only when a run picks it.
const MuiXStage = dynamic(() => import("../_grids/mui-x-stage"), { ssr: false, loading });
const ReactDataGridStage = dynamic(() => import("../_grids/react-data-grid-stage"), { ssr: false, loading });

/** The one grid the run drives; it changes only between groups of steps. */
export function Stage(): ReactNode {
  const stage = useStore(benchStore, (state) => state.stage);
  const onDriver = useCallback((driver: GridDriver | null) => registerDriver(stage, driver), [stage]);
  const key = stageKey(stage);
  return (
    <div className="h-150 w-full max-w-190 shrink-0" data-benchmark-stage>
      {stage.grid === "gridcn" && <GridcnStage key={key} kind={stage.kind} rows={stage.rows} onDriver={onDriver} />}
      {stage.grid === "mui-x" && <MuiXStage key={key} rows={stage.rows} onDriver={onDriver} />}
      {stage.grid === "react-data-grid" && <ReactDataGridStage key={key} rows={stage.rows} onDriver={onDriver} />}
    </div>
  );
}
