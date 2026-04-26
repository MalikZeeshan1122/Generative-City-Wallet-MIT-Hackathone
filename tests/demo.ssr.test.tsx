/**
 * Lightweight SSR smoke test for the /demo route.
 *
 * What this catches:
 *   - "X is not defined" ReferenceErrors triggered by the TanStack code-splitter
 *     (e.g. helpers declared after the route component).
 *   - JSX/runtime errors thrown synchronously during the initial render.
 *
 * Run with: bun run test:ssr
 */
import * as React from "react";
import { renderToString } from "react-dom/server";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { getRouter } from "../src/router";

function fail(msg: string): never {
  console.error("\n[demo.ssr.test] FAIL:", msg);
  process.exit(1);
}

function assert(cond: unknown, msg: string) {
  if (!cond) fail(msg);
}

const router = getRouter();
router.update({
  history: createMemoryHistory({ initialEntries: ["/demo"] }),
});

await router.load();
assert(!router.state.matches.some((m) => m.status === "error"), "Router failed to load /demo");

let html = "";
try {
  html = renderToString(React.createElement(RouterProvider as any, { router }));
} catch (e) {
  const err = e as Error;
  fail(`renderToString threw: ${err.name}: ${err.message}\n${err.stack ?? ""}`);
}

if (process.env.SSR_DEBUG) {
  console.log("--- HTML preview (first 800 chars) ---");
  console.log(html.slice(0, 800));
  console.log("--- length:", html.length);
}

// Key UI elements that should appear in the SSR output.
// Note: React HTML-encodes apostrophes (&#x27;), so check for "Zeeshan" + "lunch break".
const expectedSnippets = [
  "Zeeshan",                                  // hero heading (apostrophe is encoded)
  "lunch break",                          // hero heading
  "Context Sensing Layer",                // left panel
  "Quick cities",                         // city picker
  "Use my live location",                 // GPS button
  "Live context cache",                   // cache stats panel
  "Generative Offer Engine",              // right panel
  "Flow status",                          // bottom panel
];

for (const needle of expectedSnippets) {
  if (!html.includes(needle)) {
    fail(`SSR output missing expected snippet: ${JSON.stringify(needle)}`);
  }
}

console.log("[demo.ssr.test] OK — SSR rendered", html.length, "chars and contains all expected snippets.");