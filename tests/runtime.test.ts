import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Kassa must run on any runtime with fetch and Web Crypto: Node 20+, Bun, Deno, Cloudflare
// Workers and edge functions. These checks stop Node-only APIs creeping back into the library.
const SRC = join(import.meta.dirname, "..", "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : path.endsWith(".ts") ? [path] : [];
  });
}

describe("runtime portability", () => {
  const files = sourceFiles(SRC).map((path) => ({ path, code: readFileSync(path, "utf8") }));

  it("finds the source files", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each([
    ["Node built-in imports", /from\s+["']node:|require\(["']node:/],
    ["Buffer", /\bBuffer\./],
    ["process", /\bprocess\.(env|argv|exit|nextTick|cwd|platform|versions?)\b/],
  ])("doesn't use %s in src/", (_, pattern) => {
    const offenders = files.filter(({ code }) => pattern.test(code)).map(({ path }) => path);
    expect(offenders).toEqual([]);
  });
});
