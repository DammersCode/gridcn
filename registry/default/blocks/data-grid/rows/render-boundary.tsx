"use client";

import { Component, type ReactNode } from "react";
import { useDataGridLabels } from "../store";

type ResetInputs = { row: unknown; value?: unknown; column?: unknown };
type RenderBoundaryProps = ResetInputs & { fallback: ReactNode; onError: (error: unknown) => void; children: ReactNode };

/** Keeps a throw of consumer render code inside its cell or detail row; a new `row`, `value`, or `column` renders the content again. */
export class RenderBoundary extends Component<RenderBoundaryProps, ResetInputs & { failed: boolean }> {
  override state = { row: this.props.row, value: this.props.value, column: this.props.column, failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: RenderBoundaryProps, state: ResetInputs): (ResetInputs & { failed: boolean }) | null {
    // Object.is, so a NaN value does not reset the boundary into a second throw
    if (Object.is(props.row, state.row) && Object.is(props.value, state.value) && Object.is(props.column, state.column)) return null;
    return { row: props.row, value: props.value, column: props.column, failed: false };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onError(error);
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Calls a consumer render function; a throw returns `fallback`. A boundary does not run on the server, so this is what catches a server throw. */
export function renderOr(render: () => ReactNode, fallback: () => ReactNode, onError: (error: unknown) => void): ReactNode {
  try {
    return render();
  } catch (error) {
    onError(error);
    return fallback();
  }
}

/** The content of a cell whose consumer render code threw. */
export function CellRenderError(): ReactNode {
  return <span className="text-muted-foreground">{useDataGridLabels().grid.cellRenderError}</span>;
}
