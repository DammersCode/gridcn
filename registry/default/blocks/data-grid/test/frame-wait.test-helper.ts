export const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) await frame();
}

/** Resolves once `read()` returns the same value for `stableFrames` consecutive frames, so layout or scroll has stopped moving. */
export async function untilStable<T>(read: () => T, { stableFrames = 3, maxFrames = 600 }: { stableFrames?: number; maxFrames?: number } = {}): Promise<T> {
  let last = read();
  let stable = 0;
  for (let i = 0; i < maxFrames && stable < stableFrames; i++) {
    await frame();
    const next = read();
    stable = Object.is(next, last) ? stable + 1 : 0;
    last = next;
  }
  if (stable < stableFrames) throw new Error(`value did not hold for ${stableFrames} frames within ${maxFrames} frames`);
  return last;
}

/** `untilStable` for object values: compares JSON, and returns the last read. */
export async function stableJson<T>(read: () => T): Promise<T> {
  await untilStable(() => JSON.stringify(read()));
  return read();
}
