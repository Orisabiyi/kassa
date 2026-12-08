import { createHmac, timingSafeEqual } from "node:crypto";
import type { Headers } from "../types";

export function hmacHex(algorithm: "sha256" | "sha512", secret: string, payload: string): string {
  return createHmac(algorithm, secret).update(payload, "utf8").digest("hex");
}

/** Compare two hex strings in constant time, so the comparison doesn't leak timing. */
export function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  // Hex decoding drops invalid characters, so also check the decoded length matches the input.
  if (bufA.length === 0 || bufA.length !== bufB.length || bufA.length * 2 !== a.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/** Case-insensitive header lookup; joins repeated headers with a comma. */
export function getHeader(headers: Headers, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value.join(",") : value;
  }
  return undefined;
}
