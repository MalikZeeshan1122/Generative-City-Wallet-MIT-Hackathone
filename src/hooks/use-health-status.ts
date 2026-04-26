import { useEffect, useRef, useState } from "react";

export type ServiceStatus = "ok" | "degraded" | "down";

export interface HealthCheck {
  name: string;
  status: ServiceStatus;
  latencyMs?: number;
  detail?: string;
}

export interface HealthSnapshot {
  status: ServiceStatus | "unknown";
  checks: HealthCheck[];
  fetchedAt?: number;
  error?: string;
}

const POLL_MS = 60_000;

/**
 * Polls /api/health and exposes a small snapshot used by status badges.
 * Fails open (status: "unknown") on network errors so the UI never panics.
 */
export function useHealthStatus(): HealthSnapshot {
  const [snap, setSnap] = useState<HealthSnapshot>({ status: "unknown", checks: [] });
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    async function tick() {
      try {
        const res = await fetch("/api/health", { method: "GET" });
        const json = (await res.json()) as { status: ServiceStatus; checks: HealthCheck[] };
        if (!aliveRef.current) return;
        setSnap({
          status: json.status,
          checks: json.checks ?? [],
          fetchedAt: Date.now(),
        });
      } catch (e) {
        if (!aliveRef.current) return;
        setSnap((prev) => ({
          status: prev.status === "ok" ? "degraded" : prev.status,
          checks: prev.checks,
          fetchedAt: Date.now(),
          error: e instanceof Error ? e.message : "network error",
        }));
      } finally {
        if (aliveRef.current) timer = setTimeout(tick, POLL_MS);
      }
    }

    tick();
    return () => {
      aliveRef.current = false;
      if (timer) clearTimeout(timer);
    };
  }, []);

  return snap;
}