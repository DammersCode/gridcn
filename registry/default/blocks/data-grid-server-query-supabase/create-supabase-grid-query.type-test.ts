/** Compile-time-only check: a postgrest-js client, untyped or typed by its schema, has the calls the adapter downcasts the option to. */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClientLike } from "./data-grid-server-query-supabase";
import type { SupabaseClientCalls } from "./create-supabase-grid-query";

type Database = {
  public: {
    Tables: { items: { Row: { id: number; name: string }; Insert: { id?: number; name: string }; Update: { id?: number; name?: string }; Relationships: [] } };
    Views: Record<never, never>;
    Functions: { items_grid: { Args: { plan: unknown }; Returns: unknown } };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};

export const clients: SupabaseClientCalls[] = [new PostgrestClient("https://example.test"), new PostgrestClient<Database>("https://example.test")];
export const option: SupabaseClientLike = new PostgrestClient<Database>("https://example.test");
declare const calls: SupabaseClientCalls;
export const callsAreAClient: SupabaseClientLike = calls;
