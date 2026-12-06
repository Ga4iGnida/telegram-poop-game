import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "../static");
const TEXT_FILE = /\.(?:js|json|html|css)$/i;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

describe("static asset references", () => {
  it("does not reference missing /game/assets files", () => {
    const refs = new Map<string, string[]>();
    for (const file of walk(ROOT).filter((path) => TEXT_FILE.test(path))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/\/game\/assets\/[A-Za-z0-9_./%-]+/g)) {
        const ref = match[0].split("?")[0];
        // Dynamic prefixes are assembled at runtime, e.g. /game/assets/cards/${id}.
        if (ref.endsWith("/") || /\/[^/]*_$/.test(ref)) continue;
        refs.set(ref, [...(refs.get(ref) || []), file]);
      }
    }

    const missing = [...refs.keys()]
      .filter((ref) => !existsSync(join(ROOT, ref)))
      .map((ref) => `${ref} (${refs.get(ref)!.slice(0, 2).join(", ")})`);

    expect(missing).toEqual([]);
  });
});
