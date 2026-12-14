import type { CreatePaymentResult } from "./types";

export interface StoredPayment {
  /** Hash of the request parameters, to catch a key reused for a different payment. */
  fingerprint: string;
  result: CreatePaymentResult;
}

/**
 * Where Kassa remembers the result for each idempotency key.
 * Back it with Redis or a database when you run more than one server instance.
 *
 * Kassa only merges concurrent calls with the same key inside one process. Across instances,
 * two simultaneous calls can both miss `get` and each create a checkout (no money moves until
 * the customer pays, but they may see two). To rule that out, serialise calls per key, for
 * example with a lock around `createPayment`.
 */
export interface IdempotencyStore {
  get(key: string): Promise<StoredPayment | undefined>;
  set(key: string, value: StoredPayment): Promise<void>;
}

/** In-memory store for tests and single-instance apps. Entries expire after `ttlMs` (24h). */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, { value: StoredPayment; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 24 * 60 * 60 * 1000,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string): Promise<StoredPayment | undefined> {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }

    return entry.value;
  }

  async set(key: string, value: StoredPayment): Promise<void> {
    const now = this.now();

    // Entries are kept in insertion order and share one TTL, so the oldest are at the front:
    // drop expired ones from there, so keys that are never read again don't pile up.
    for (const [oldKey, entry] of this.entries) {
      if (entry.expiresAt > now) break;
      this.entries.delete(oldKey);
    }

    this.entries.delete(key); // Re-insert at the back so the order stays sorted by expiry.
    this.entries.set(key, { value, expiresAt: now + this.ttlMs });
  }
}
