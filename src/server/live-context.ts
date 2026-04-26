import { createServerFn } from "@tanstack/react-start";
import type { LiveContextInput, LiveContextResult } from "@/server/live-context.server";

export type { LiveContextInput, LiveContextResult } from "@/server/live-context.server";

export const fetchLiveContext = createServerFn({ method: "POST" })
  .inputValidator((d: LiveContextInput) => d)
  .handler(async ({ data }): Promise<LiveContextResult> => {
    const { computeLiveContext } = await import("@/server/live-context.server");
    return computeLiveContext(data);
  });