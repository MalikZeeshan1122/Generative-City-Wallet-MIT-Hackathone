/**
 * Unit tests for the toLatin() sanitizer and pickEnglishName() helper used
 * by the reverse-geocoding pipeline in src/server/live-context.server.ts.
 *
 * Run with: bun run tests/sanitizer.test.ts
 *
 * Why pickEnglishName matters for the "ضلع بہاولپور" → "Bahawalpur" case:
 * `toLatin` is intentionally a *sanitizer* — it strips non-Latin script and
 * returns "" for pure Urdu/Arabic input (we never blindly transliterate,
 * because Urdu→Latin without a dictionary is unreliable and would invent
 * wrong city names). The actual translation comes from Nominatim's
 * `name:en` namedetails field. `pickEnglishName` walks the candidate list
 * `[name:en, city, town, ...]`, runs each through `toLatin`, and returns
 * the first one that yields real Latin words. End-to-end, that means:
 *
 *   raw nominatim payload for Bahawalpur, Pakistan
 *     → namedetails["name:en"] === "Bahawalpur"
 *     → address.city === "ضلع بہاولپور"
 *   pickEnglishName(["Bahawalpur", "ضلع بہاولپور", ...]) === "Bahawalpur"
 *
 * which is the value that flows into context.city and the offer pipeline.
 */
import { toLatin, pickEnglishName } from "../src/server/live-context.server";

let passed = 0;
let failed = 0;

function assertEq(actual: unknown, expected: unknown, name: string) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } else {
    failed += 1;
    console.error(
      `  \u2717 ${name}\n      expected ${JSON.stringify(expected)}\n      got      ${JSON.stringify(actual)}`
    );
  }
}

console.log("toLatin()");

// 1. Pure Latin input passes through unchanged.
assertEq(toLatin("Bahawalpur"), "Bahawalpur", "keeps plain Latin input");
assertEq(toLatin("Stuttgart"), "Stuttgart", "keeps plain Latin input (Stuttgart)");

// 2. Diacritics are stripped via NFKD decomposition.
assertEq(toLatin("München"), "Munchen", "strips German umlaut");
assertEq(toLatin("Café"), "Cafe", "strips French acute accent");
assertEq(toLatin("São Paulo"), "Sao Paulo", "strips tilde and keeps spacing");

// 3. Mixed-script inputs keep the Latin half and drop the rest.
assertEq(
  toLatin("Bahawalpur ضلع"),
  "Bahawalpur",
  "mixed Latin + Urdu keeps the Latin substring"
);

// 4. Pure non-Latin input returns "" (the empty sentinel that signals
//    "nothing usable — caller must fall back").
assertEq(toLatin("ضلع بہاولپور"), "", "pure Urdu input returns empty string");
assertEq(toLatin("東京"), "", "pure Japanese input returns empty string");
assertEq(toLatin(""), "", "empty input returns empty string");
assertEq(toLatin(null), "", "null input returns empty string");
assertEq(toLatin(undefined), "", "undefined input returns empty string");

// 5. Whitespace is collapsed.
assertEq(toLatin("  Hello   World  "), "Hello World", "collapses internal whitespace");

console.log("\npickEnglishName()");

// 6. Picks the first candidate that yields real Latin words — exactly the
//    "ضلع بہاولپور" → "Bahawalpur" case the user asked us to verify.
assertEq(
  pickEnglishName(["Bahawalpur", "ضلع بہاولپور"]),
  "Bahawalpur",
  "prefers Latin name when present alongside Urdu"
);
assertEq(
  pickEnglishName([null, undefined, "ضلع بہاولپور", "Bahawalpur District"]),
  "Bahawalpur District",
  "skips empty/non-Latin and picks the first Latin candidate"
);

// 7. Single-letter or punctuation-only candidates are skipped (the regex
//    requires at least 2 Latin word chars so "X" or "-" don't slip through).
assertEq(
  pickEnglishName(["X", "-", "Stuttgart"]),
  "Stuttgart",
  "skips too-short candidates"
);

// 8. All-empty / all-non-Latin returns "" so caller can fall back to a
//    generic placeholder ("your city").
assertEq(
  pickEnglishName(["ضلع بہاولپور", "東京", null]),
  "",
  "all non-Latin returns empty string"
);

console.log(`\n${failed === 0 ? "OK" : "FAIL"} — ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);