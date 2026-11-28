import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

type Order = { id: string; total: number };
const initial: Order[] = [{ id: "a", total: 1 }, { id: "b", total: 2 }];

/** The cache value after the docs' `onDataChange={(next) => queryClient.setQueryData(key, next)}`. */
async function storedAfterWrite(structuralSharing: boolean | undefined) {
  const client = new QueryClient();
  function Orders() {
    useQuery({ queryKey: ["orders"], queryFn: async () => initial, ...(structuralSharing === undefined ? {} : { structuralSharing }) });
    return null;
  }
  render(
    <QueryClientProvider client={client}>
      <Orders />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.getQueryData(["orders"])).toBe(initial));
  const next = [{ ...initial[0]!, total: 5 }, initial[1]!];
  client.setQueryData(["orders"], next);
  return { next, stored: client.getQueryData<Order[]>(["orders"]) };
}

describe("fetch-cache recipe: React Query hands onDataChange's array back to the grid", () => {
  it("stores the same array with structuralSharing: false", async () => {
    const { next, stored } = await storedAfterWrite(false);
    expect(stored).toBe(next);
  });

  it("stores a copy with the default structural sharing", async () => {
    const { next, stored } = await storedAfterWrite(undefined);
    expect(stored).not.toBe(next);
    expect(stored).toEqual(next);
  });
});
