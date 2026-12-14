import type { Headers } from "../types";

const encoder = new TextEncoder();

/**
 * Check whether any of `signaturesHex` is a valid HMAC of `payload` under `secret`.
 *
 * Uses Web Crypto, which compares signatures in constant time and works on every runtime:
 * Node 20+, Bun, Deno, Cloudflare Workers and edge functions.
 */
export async function verifyHmacHex(
  algorithm: "SHA-256" | "SHA-512",
  secret: string,
  payload: string,
  signaturesHex: string[],
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: algorithm },
    false,
    ["verify"],
  );
  const data = encoder.encode(payload);

  for (const signatureHex of signaturesHex) {
    const signature = hexToBytes(signatureHex);
    if (signature && (await crypto.subtle.verify("HMAC", key, signature, data))) return true;
  }

  return false;
}

/** Decode a hex string, or return undefined if it isn't valid, non-empty hex. */
function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | undefined {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return undefined;

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);

  return bytes;
}

/** Case-insensitive header lookup; joins repeated headers with a comma. */
export function getHeader(headers: Headers, name: string): string | undefined {
  const wanted = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === wanted) return Array.isArray(value) ? value.join(",") : value;
  }

  return undefined;
}
