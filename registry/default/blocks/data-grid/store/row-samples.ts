const SAMPLES = 32;

/**
 * Whether `differs` holds at one of 32 evenly spaced positions of `[0, n)`. A position that `usable` rejects moves on to
 * the next usable one, so a sparse range (a run of holes, unresolved ids) still samples usable positions; each position
 * is visited once. `extra`, such as the position of the active row, is checked first when usable.
 */
export function sampleDiffers(n: number, usable: (i: number) => boolean, differs: (i: number) => boolean, extra = -1): boolean {
  if (extra >= 0 && extra < n && usable(extra) && differs(extra)) return true;
  let next = 0;
  for (let k = 0; k < SAMPLES && n > 0; k++) {
    let i = Math.max(next, Math.round((k * (n - 1)) / (SAMPLES - 1)));
    while (i < n && !usable(i)) i++;
    if (i >= n) return false;
    if (differs(i)) return true;
    next = i + 1;
  }
  return false;
}
