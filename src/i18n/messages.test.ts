import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * i18n lint (PLAN §9): "no hard-coded strings; bn+en catalogs complete".
 *
 * Two halves:
 *  1. the catalogs must stay in lockstep - same keys, same placeholders, no
 *     blank values. A key added to one locale and forgotten in the other is
 *     the classic way a Bengali user ends up seeing an English string (or a
 *     raw `undefined`);
 *  2. UI source must not carry Bengali text that belongs in a catalog.
 */

const MESSAGES_DIR = fileURLToPath(new URL("../../messages/", import.meta.url));
const SRC_DIR = fileURLToPath(new URL("../", import.meta.url));

const en = JSON.parse(readFileSync(join(MESSAGES_DIR, "en.json"), "utf8")) as Msg;
const bn = JSON.parse(readFileSync(join(MESSAGES_DIR, "bn.json"), "utf8")) as Msg;

type Msg = Record<string, unknown>;

/** Dot-paths of every leaf value, e.g. "Dashboard.kpiOpenWeeks". */
function leafPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    leafPaths(v, prefix ? `${prefix}.${k}` : k),
  );
}

function leafEntries(value: unknown, prefix = ""): Array<[string, string]> {
  if (value === null || typeof value !== "object") return [[prefix, String(value)]];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    leafEntries(v, prefix ? `${prefix}.${k}` : k),
  );
}

/**
 * Simple `{identifier}` placeholders, with ICU plural/select branch bodies
 * removed first.
 *
 * `{count, plural, =0 {Notifications} other {…({count} unread)}}` must not
 * report `Notifications` as a placeholder - it is a branch literal, and it
 * only exists in English (the Bengali branch is বিজ্ঞপ্তি), which produced a
 * false mismatch. Real substituted values such as the `{count}` inside the
 * branch are still picked up.
 */
function placeholders(text: string): string {
  const withoutBranches = text.replace(
    /(?:=\d+|zero|one|two|few|many|other|male|female)\s*\{\s*[A-Za-z_][A-Za-z0-9_]*\s*\}/g,
    "",
  );
  return [...withoutBranches.matchAll(/\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)]
    .map((m) => m[1])
    .sort()
    .join("|");
}

const enPaths = leafPaths(en).sort();
const bnPaths = leafPaths(bn).sort();

describe("message catalogs are complete", () => {
  it("exposes the same namespaces", () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
  });

  it("has every English key in Bengali", () => {
    const missing = enPaths.filter((p) => !bnPaths.includes(p));
    expect(missing).toEqual([]);
  });

  it("has no Bengali-only keys (a removed English string nobody noticed)", () => {
    const extra = bnPaths.filter((p) => !enPaths.includes(p));
    expect(extra).toEqual([]);
  });

  it("has no blank values", () => {
    const blank = [
      ...leafEntries(en).filter(([, v]) => v.trim() === ""),
      ...leafEntries(bn).filter(([, v]) => v.trim() === ""),
    ].map(([k]) => k);
    expect(blank).toEqual([]);
  });

  it("uses the same placeholders in both locales", () => {
    const enMap = new Map(leafEntries(en));
    const mismatched: string[] = [];
    for (const [key, value] of leafEntries(bn)) {
      const other = enMap.get(key);
      if (other === undefined) continue;
      const a = placeholders(value);
      const b = placeholders(other);
      if (a !== b) mismatched.push(`${key}: en=[${b}] bn=[${a}]`);
    }
    expect(mismatched).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Hard-coded UI strings
// ---------------------------------------------------------------------------

/**
 * Deliberate exceptions, both defensible:
 *  - ৳ is the taka SIGN: it is currency, identical in both locales, and the
 *    client's spreadsheets use it as-is;
 *  - বাংলা is a language endonym: a language is always named in its own
 *    script (the picker shows বাংলা / English regardless of UI locale).
 */
const ALLOWED = ["৳", "বাংলা"];

function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    // Not after ":" so protocol separators in URLs survive.
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

const BENGALI_RUN = /[ঀ-৿][ঀ-৿\s।॥]*/g;

/** Bengali text in a source file, comments removed, whitespace trimmed. */
function bengaliRuns(src: string): string[] {
  return (stripComments(src).match(BENGALI_RUN) ?? [])
    .map((run) => run.trim())
    .filter((run) => run.length > 0);
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "generated" || entry === "node_modules") continue;
      sourceFiles(full, out);
    } else if (/\.tsx$/.test(entry) && !/\.test\.tsx$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("UI source carries no hard-coded Bengali", () => {
  const files = sourceFiles(SRC_DIR);

  it("scans a meaningful number of components", () => {
    // Guards against the scanner silently matching nothing.
    expect(files.length).toBeGreaterThan(30);
  });

  it("keeps every Bengali run inside the allow-list", () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const text of bengaliRuns(readFileSync(file, "utf8"))) {
        if (ALLOWED.includes(text)) continue;
        offenders.push(`${file.replace(SRC_DIR, "src/")}: ${text.slice(0, 40)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("actually detects Bengali (the scanner is not vacuous)", () => {
    // Guards the detector itself: a regex that never matches would make the
    // allow-list test above pass forever while catching nothing.
    expect(bengaliRuns('const label = "কঠিন শব্দ";')).toEqual(["কঠিন শব্দ"]);
    expect(bengaliRuns("const amount = ৳100;")).toEqual(["৳"]);
    expect(bengaliRuns("// শুধুমাত্র মন্তব্য, কোডে নয়")).toEqual([]); // comments ignored
    expect(bengaliRuns('const url = "https://x.example/a"; // ok')).toEqual([]);
  });

  it("does not flag the two deliberate exceptions", () => {
    for (const allowed of ALLOWED) {
      expect(bengaliRuns(`const x = "${allowed}";`)).toEqual([allowed]);
      expect(ALLOWED.includes(allowed)).toBe(true);
    }
  });
});
