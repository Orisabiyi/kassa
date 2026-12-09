import { describe, expect, it } from "vitest";
import { MemoryIdempotencyStore, type StoredPayment } from "../src";

const value: StoredPayment = {
  fingerprint: "f",
  result: { gateway: "g", reference: "r", checkout: { type: "redirect", url: "u" } },
};

describe("MemoryIdempotencyStore", () => {
  it("expires entries after the TTL", async () => {
    let clock = 0;
    const store = new MemoryIdempotencyStore(1000, () => clock);
    await store.set("a", value);
    clock = 999;
    expect(await store.get("a")).toEqual(value);
    clock = 1000;
    expect(await store.get("a")).toBeUndefined();
  });

  it("drops expired entries that are never read again", async () => {
    let clock = 0;
    const store = new MemoryIdempotencyStore(1000, () => clock);
    await store.set("old", value);
    clock = 500;
    await store.set("middle", value);
    clock = 1200;
    await store.set("new", value);
    const entries = (store as unknown as { entries: Map<string, unknown> }).entries;
    expect([...entries.keys()]).toEqual(["middle", "new"]);
  });

  it("moves a re-set key to the back, so pruning stays in expiry order", async () => {
    let clock = 0;
    const store = new MemoryIdempotencyStore(1000, () => clock);
    await store.set("a", value);
    await store.set("b", value);
    clock = 900;
    await store.set("a", value); // now expires at 1900
    clock = 1500;
    await store.set("c", value);
    expect(await store.get("a")).toEqual(value);
    expect(await store.get("b")).toBeUndefined();
  });
});
