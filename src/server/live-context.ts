import { createServerFn } from "@tanstack/react-start";
import type { LiveContextInput, LiveContextResult } from "@/server/live-context.server";

// Re-export types so existing client imports (`from "@/server/live-context"`)
// keep type access without pulling in the server-only implementation.
export type { LiveContextInput, LiveContextResult } from "@/server/live-context.server";

/**
 * Thin RPC wrapper. The heavy lifting lives in `live-context.server.ts`,
 * which imports server-only modules (`client.server`). The dynamic import
 * keeps that file out of the client bundle while still letting any client
 * code call `fetchLiveContext` as a server function.
 */
export const fetchLiveContext = createServerFn({ method: "POST" })
  .inputValidator((d: LiveContextInput) => d)
  .handler(async ({ data }): Promise<LiveContextResult> => {
    const { computeLiveContext } = await import("@/server/live-context.server");
    return computeLiveContext(data);
  });