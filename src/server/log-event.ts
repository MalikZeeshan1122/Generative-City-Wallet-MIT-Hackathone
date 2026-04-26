import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type Level = "info" | "warn" | "error";

export interface LogEventInput {
  source: string;          // e.g. "geolocation", "offer-generation", "live-context"
  level: Level;
  message: string;
  details?: Record<string, unknown>;
  route?: string;
  userAgent?: string;
}

/**
 * Records a production diagnostic event to the event_logs table.
 * - Writes go through the service-role client (bypasses RLS — safe because
 *   this is a server function, never reachable from untrusted code).
 * - Never throws. A logging failure must NOT break the calling flow.
 * - Sanitises details payload to a soft size cap so a runaway error does
 *   not blow up the row.
 */
export const logEvent = createServerFn({ method: "POST" })
  .inputValidator((d: LogEventInput) => d)
  .handler(async ({ data }) => {
    try {
      const message = String(data.message ?? "").slice(0, 1000);
      const source = String(data.source ?? "unknown").slice(0, 80);
      const route = data.route ? String(data.route).slice(0, 200) : null;
      const userAgent = data.userAgent ? String(data.userAgent).slice(0, 400) : null;

      let details: Record<string, unknown> | null = null;
      if (data.details && typeof data.details === "object") {
        try {
          const json = JSON.stringify(data.details);
          details = json.length > 8000
            ? { _truncated: true, preview: json.slice(0, 4000) }
            : (data.details as Record<string, unknown>);
        } catch {
          details = { _serialisationFailed: true };
        }
      }

      const { error } = await supabaseAdmin.from("event_logs").insert({
        source,
        level: data.level,
        message,
        details: details as never,
        route,
        user_agent: userAgent,
      });

      if (error) {
        console.error("[logEvent] insert failed:", error.message);
        return { ok: false as const, error: error.message };
      }
      // Mirror to server logs so it shows in server-function-logs too.
      const tag = `[event:${source}:${data.level}]`;
      const logFn =
        data.level === "error" ? console.error : data.level === "warn" ? console.warn : console.log;
      logFn(tag, message, details ?? "");
      return { ok: true as const };
    } catch (e) {
      console.error("[logEvent] exception:", e);
      return { ok: false as const, error: e instanceof Error ? e.message : "unknown" };
    }
  });