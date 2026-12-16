import type { createWarnOnce } from "../is-dev";
import type { FilterNode, SortSpec } from "../types";
import type { DataGridSyncProps } from "./sync-props-types";

type WarnOnce = ReturnType<typeof createWarnOnce>;
type Handler<A> = (next: A) => void;

/** Warns once per grid that `old` is a deprecated name of `current`. */
export function warnRenamed(warnOnce: WarnOnce, old: string, current: string): void {
  warnOnce(`renamed ${old}`, `\`${old}\` is deprecated: use \`${current}\`.`);
}

const sortJoins = new WeakMap<Handler<SortSpec[]>, WeakMap<Handler<SortSpec[]>, Handler<SortSpec[]>>>();
const filterJoins = new WeakMap<Handler<FilterNode[]>, WeakMap<Handler<FilterNode[]>, Handler<FilterNode[]>>>();

// Cached per pair, so a rerender with the same handlers keeps the joined identity.
function join<A>(cache: WeakMap<Handler<A>, WeakMap<Handler<A>, Handler<A>>>, current: Handler<A> | undefined, old: Handler<A>): Handler<A> {
  if (!current || current === old) return old;
  let inner = cache.get(current);
  if (!inner) cache.set(current, (inner = new WeakMap()));
  let both = inner.get(old);
  if (!both) {
    both = (next) => {
      try {
        current(next);
      } finally {
        old(next);
      }
    };
    inner.set(old, both);
  }
  return both;
}

/** Moves the deprecated `onSortChange` and `onFilterChange` onto their new names; when both names are given, both run. */
export function withRenamedHandlers<P extends Pick<DataGridSyncProps<never>, "onSortChange" | "onSortStateChange" | "onFilterChange" | "onFilterStateChange">>(props: P, warnOnce: WarnOnce): P {
  const { onSortChange, onFilterChange } = props;
  if (!onSortChange && !onFilterChange) return props;
  const next: P = { ...props, onSortChange: undefined, onFilterChange: undefined };
  if (onSortChange) {
    warnRenamed(warnOnce, "onSortChange", "onSortStateChange");
    next.onSortStateChange = join(sortJoins, props.onSortStateChange, onSortChange);
  }
  if (onFilterChange) {
    warnRenamed(warnOnce, "onFilterChange", "onFilterStateChange");
    next.onFilterStateChange = join(filterJoins, props.onFilterStateChange, onFilterChange);
  }
  return next;
}
