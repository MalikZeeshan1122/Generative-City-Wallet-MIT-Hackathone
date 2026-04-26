#!/usr/bin/env node
/**
 * Startup check: scan src/ and tests/ for `@/server/*` import specifiers that
 * have previously caused SSR module-resolution failures.
 *
 * Usage: node scripts/check-server-imports.mjs
 * Exit code: 1 if any flagged imports are found, 0 otherwise.
 *
 * Rationale: TanStack Start's SSR runtime occasionally fails to resolve
 * `@/server/...` aliases inside `.server.ts` files or dynamic imports.
 * Relative paths (`./live-context.server`, `../server/live-context`) are
 * always safe. This check fails fast so we catch regressions in CI/dev.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOTS = ["src", "tests"];
const EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);

// Specifiers that have caused runtime "Cannot find module" errors in SSR.
// Add new ones here as we discover them.
const FORBIDDEN_PATTERNS = [
  /from\s+["']@\/server\/live-context(?:\.server)?["']/g,
  /import\(\s*["']@\/server\/live-context(?:\.server)?["']\s*\)/g,
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (EXTS.has(full.slice(full.lastIndexOf(".")))) out.push(full);
  }
  return out;
}

const offenders = [];
for (const root of ROOTS) {
  let files;
  try {
    files = walk(root);
  } catch {
    continue;
  }
  for (const file of files) {
    const raw = readFileSync(file, "utf8");
    // Strip line and block comments so docstrings mentioning the path
    // (e.g. example specifiers in comments) don't trigger false positives.
    const src = raw
      .replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, " "))
      .replace(/(^|[^:])\/\/[^\n]*/g, (m, p) => p + "");
    for (const pat of FORBIDDEN_PATTERNS) {
      pat.lastIndex = 0;
      let m;
      while ((m = pat.exec(src)) !== null) {
        const line = src.slice(0, m.index).split("\n").length;
        offenders.push({ file: relative(process.cwd(), file), line, snippet: m[0] });
      }
    }
  }
}

if (offenders.length > 0) {
  console.error("\n✖ Unsafe `@/server/*` imports detected (use a relative path instead):\n");
  for (const o of offenders) {
    console.error(`  ${o.file}:${o.line}  ${o.snippet}`);
  }
  console.error(
    "\n  These specifiers have caused 'Cannot find module' SSR errors.\n" +
      "  Replace with a relative path, e.g. `../server/live-context` or `./live-context.server`.\n"
  );
  process.exit(1);
}

console.log("✓ No unsafe @/server/* import specifiers found.");