/** An array read at an index the caller knows is in range. */
export const slot = <T>(array: ArrayLike<T>, index: number): T => array[index]!;
