// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, cloudflare (build-only),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... } }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Build-time perf warnings:
// - Warn (do not fail) when any client chunk exceeds 500kB.
// - Vite's default warning threshold is 500kB; we make it explicit here so the
//   intent is documented and easy to tune.
export default defineConfig({
  vite: {
    build: {
      chunkSizeWarningLimit: 500,
    },
  },
});
