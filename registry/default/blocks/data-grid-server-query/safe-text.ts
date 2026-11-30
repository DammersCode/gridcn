/** `String(value ?? "")` that falls back to `""` when the conversion throws (null-prototype objects). */
export function toSafeText(value: unknown): string {
  if (value == null) return "";
  try {
    return String(value);
  } catch {
    return "";
  }
}

/** A plain object of an untrusted request: not `null` and not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
