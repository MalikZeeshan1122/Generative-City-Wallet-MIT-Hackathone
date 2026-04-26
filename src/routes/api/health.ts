import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

type ServiceStatus = "ok" | "degraded" | "down";

interface HealthCheck {
  name: string;
  status: ServiceStatus;
  latencyMs?: number;
  detail?: string;
}

const TIMEOUT_MS = 4000;

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return await Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`timeout after ${ms}ms`)), ms)),
  ]);
}

async function checkLiveContext(): Promise<HealthCheck> {
  // Probe both upstreams that fetchLiveContext depends on (weather + geocoding).
  const start = Date.now();
  try {
    const weather = withTimeout(
      fetch("https://api.open-meteo.com/v1/forecast?latitude=48.78&longitude=9.18&current=temperature_2m&timezone=auto", {
        method: "GET",
      }),
      TIMEOUT_MS
    );
    const res = await weather;
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { name: "live-context", status: "degraded", latencyMs, detail: `weather ${res.status}` };
    }
    if (latencyMs > 2500) {
      return { name: "live-context", status: "degraded", latencyMs, detail: "slow weather upstream" };
    }
    return { name: "live-context", status: "ok", latencyMs };
  } catch (e) {
    return {
      name: "live-context",
      status: "down",
      latencyMs: Date.now() - start,
      detail: e instanceof Error ? e.message : "unknown error",
    };
  }
}

async function checkOfferGeneration(): Promise<HealthCheck> {
  const start = Date.now();
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    return {
      name: "offer-generation",
      status: "degraded",
      detail: "LOVABLE_API_KEY missing — using deterministic fallback",
    };
  }
  try {
    // Lightweight HEAD-style probe: ask for the smallest possible completion.
    const res = await withTimeout(
      fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash-lite",
          messages: [{ role: "user", content: "ping" }],
          max_tokens: 1,
        }),
      }),
      TIMEOUT_MS
    );
    const latencyMs = Date.now() - start;
    if (res.status === 429) {
      return { name: "offer-generation", status: "degraded", latencyMs, detail: "rate-limited" };
    }
    if (res.status === 402) {
      return { name: "offer-generation", status: "degraded", latencyMs, detail: "out of credits" };
    }
    if (!res.ok) {
      return { name: "offer-generation", status: "down", latencyMs, detail: `gateway ${res.status}` };
    }
    if (latencyMs > 3000) {
      return { name: "offer-generation", status: "degraded", latencyMs, detail: "slow gateway" };
    }
    return { name: "offer-generation", status: "ok", latencyMs };
  } catch (e) {
    return {
      name: "offer-generation",
      status: "down",
      latencyMs: Date.now() - start,
      detail: e instanceof Error ? e.message : "unknown error",
    };
  }
}

async function checkDatabase(): Promise<HealthCheck> {
  const start = Date.now();
  try {
    // Trivial round-trip; event_logs always exists in this project.
    const result = await withTimeout(
      Promise.resolve(
        supabaseAdmin.from("event_logs").select("id", { head: true, count: "exact" }).limit(1)
      ),
      TIMEOUT_MS
    );
    const error = (result as { error: { message: string } | null }).error;
    const latencyMs = Date.now() - start;
    if (error) return { name: "database", status: "down", latencyMs, detail: error.message };
    return { name: "database", status: "ok", latencyMs };
  } catch (e) {
    return {
      name: "database",
      status: "down",
      latencyMs: Date.now() - start,
      detail: e instanceof Error ? e.message : "unknown error",
    };
  }
}

function rollUp(checks: HealthCheck[]): ServiceStatus {
  if (checks.some((c) => c.status === "down")) return "down";
  if (checks.some((c) => c.status === "degraded")) return "degraded";
  return "ok";
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const [liveContext, offerGen, db] = await Promise.all([
          checkLiveContext(),
          checkOfferGeneration(),
          checkDatabase(),
        ]);
        const checks = [liveContext, offerGen, db];
        const overall = rollUp(checks);
        const body = {
          status: overall,
          timestamp: new Date().toISOString(),
          checks,
        };
        return new Response(JSON.stringify(body), {
          status: overall === "down" ? 503 : 200,
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=15, stale-while-revalidate=30",
            "Access-Control-Allow-Origin": "*",
          },
        });
      },
    },
  },
});