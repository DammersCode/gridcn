/** The emit order of the arrays a store handed to `onDataChange`: it tells a late echo of an in-flight write from an array the app chose. */
export type EchoSequence = {
  seqOf: WeakMap<object, number>;
  emitted: number;
  /** The newest own array a sync has seen. */
  synced: number;
  /** The prop the last sync kept out, so the same prop in the next sync stays out. */
  keptOut: object | null;
};

export function createEchoSequence(): EchoSequence {
  return { seqOf: new WeakMap(), emitted: 0, synced: 0, keptOut: null };
}

export function recordEmit(echoes: EchoSequence, next: readonly unknown[]): void {
  echoes.seqOf.set(next, ++echoes.emitted);
}

/**
 * Whether a controlled `data` prop is a late echo that the store keeps out: an own array that no sync
 * has seen, while the store holds a newer own array, so a later write is still on its way to the app.
 * An own array at or below the newest synced one (an app undo) and every other array win.
 */
export function isLateEcho(echoes: EchoSequence, prop: readonly unknown[], storeData: readonly unknown[]): boolean {
  const seq = echoes.seqOf.get(prop);
  const late = seq !== undefined && (prop === echoes.keptOut || (seq > echoes.synced && (echoes.seqOf.get(storeData) ?? 0) > seq));
  echoes.keptOut = late ? prop : null;
  if (seq !== undefined) echoes.synced = Math.max(echoes.synced, seq);
  return late;
}
