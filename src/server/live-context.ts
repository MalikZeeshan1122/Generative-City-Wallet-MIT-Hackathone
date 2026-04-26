import { createServerFn } from "@tanstack/react-start";
import type { LiveContextInput, LiveContextResult } from "./live-context.server";

// Re-export types so existing client imports (`from "@/server/live-context"`)
// keep type access without pulling in the server-only implementation.
export type { LiveContextInput, LiveContextResult } from "./live-context.server";

/**
 * Thin RPC wrapper. The heavy lifting lives in `live-context.server.ts`,
 * which imports server-only modules (`client.server`). The dynamic import
 * keeps that file out of the client bundle while still letting any client
 * code call `fetchLiveContext` as a server function.
 */
export const fetchLiveContext = createServerFn({ method: "POST" })
  .inputValidator((d: LiveContextInput) => d)
  .handler(async ({ data }): Promise<LiveContextResult> => {
    const { computeLiveContext } = await import("./live-context.server");
    return computeLiveContext(data);
  });

/**
 * Server function exposed to the client: drops every cached live-context
 * entry so the next `fetchLiveContext` call re-runs reverse geocoding,
 * weather, and Overpass against the live upstream APIs. The UI surfaces
 * this as the "Clear geocode cache" button in the debug drawer.
 */
export const clearGeocodeCache = createServerFn({ method: "POST" })
  .handler(async (): Promise<{ cleared: number }> => {
    const { clearLiveContextCache } = await import("./live-context.server");
    return clearLiveContextCache();
  });