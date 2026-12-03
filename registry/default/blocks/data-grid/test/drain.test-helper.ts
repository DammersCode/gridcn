import { act } from "@testing-library/react";

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const TIMER_RESOLUTION_MS = 2;

/** Flushes promise chains and the zero-delay timers they schedule: each round spins event-loop turns until a timer set at its start is due. */
export async function drain(rounds = 8): Promise<void> {
  for (let round = 0; round < rounds; round++) {
    const due = performance.now() + TIMER_RESOLUTION_MS;
    do await act(turn);
    while (performance.now() < due);
  }
}
