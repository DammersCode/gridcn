"use client";

import { Component, createContext, type ReactNode } from "react";
import { useDataGridLabels } from "../store";
import { reportOnce } from "../store/write-ack";

type RenderBoundaryProps = {
  /** Reports the first throw of `slot` per scope (a grid). Without a scope the throw goes on to the app, as with `enableCellErrorBoundary={false}`. */
  scope: object | undefined;
  slot: string;
  row: unknown;
  value?: unknown;
  column?: unknown;
  fallback: ReactNode;
  onError?: (() => void) | undefined;
  children: ReactNode;
};
type RenderBoundaryState = { failed: boolean; error?: unknown; last: RenderBoundaryProps };

/** Keeps a throw of consumer render code inside its cell or detail row; a new `row`, `value`, or `column` renders the content again. */
export class RenderBoundary extends Component<RenderBoundaryProps, RenderBoundaryState> {
  override state: RenderBoundaryState = { failed: false, last: this.props };

  static getDerivedStateFromError(error: unknown): Partial<RenderBoundaryState> {
    return { failed: true, error };
  }

  static getDerivedStateFromProps(props: RenderBoundaryProps, { last }: RenderBoundaryState): Partial<RenderBoundaryState> | null {
    // Object.is, so a NaN value does not reset the boundary into a second throw
    return Object.is(props.row, last.row) && Object.is(props.value, last.value) && Object.is(props.column, last.column) ? null : { failed: false, last: props };
  }

  override componentDidCatch(error: unknown): void {
    if (!this.props.scope) return;
    reportOnce(this.props.scope, this.props.slot, error);
    this.props.onError?.();
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!this.props.scope) throw this.state.error;
    return this.props.fallback;
  }
}

/** Whether a cell wraps its content in its own {@link RenderBoundary}: true outside a {@link CellBoundaryGate}. */
export const CellBoundaryContext = createContext(true);

/**
 * One boundary for the body rows instead of one per cell, which a plain mount paid for every cell.
 * The first throw that reaches it gives every cell its own boundary; the throwing cell renders again and its boundary catches.
 * A throw outside a cell throws again in the same render, so React passes it on to the app.
 */
export class CellBoundaryGate extends Component<{ children: ReactNode }, { perCell: boolean }> {
  override state = { perCell: false };

  static getDerivedStateFromError(): { perCell: boolean } {
    return { perCell: true };
  }

  override render(): ReactNode {
    return <CellBoundaryContext value={this.state.perCell}>{this.props.children}</CellBoundaryContext>;
  }
}

/**
 * Calls a render function of the app as its own component under a {@link RenderBoundary}. Its hooks, `use`, and
 * throws then belong to this component, so a suspend reaches the app's Suspense boundary and a throw reaches the
 * error boundary; a try/catch around the call would swallow React's suspend signal.
 */
export function RenderFunction<T>({ render, ctx }: { render: (ctx: T) => ReactNode; ctx: T }): ReactNode {
  return render(ctx);
}

/** The content of a cell whose consumer render code threw. */
export function CellRenderError(): ReactNode {
  return <span className="text-muted-foreground">{useDataGridLabels().grid.cellRenderError}</span>;
}
