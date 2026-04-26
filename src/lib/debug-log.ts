import type { CityContext } from "@/lib/context-types";
import type { ConsentState, RequestStatus } from "@/lib/wallet-storage";

export type DebugEntry = {
  id: string;
  timestamp: number;
  kind: "context" | "generate" | "refresh" | "retry" | "consent" | "redeem";
  summary: string;
  // Context inputs that were actually used for this attempt.
  inputs?: {
    city?: string;
    tempC?: number;
    condition?: string;
    hour?: number;
    weekday?: string;
    density?: number;
    intent?: string;
    merchant?: string;
    // For redeem entries: token / status / outcome — all optional, free-form.
    token?: string;
    status?: string;
    outcome?: string;
    skippedReason?: string;
    error?: string;
  };
  // Server-reported request status snapshot for the attempt.
  requestStatus?: Partial<RequestStatus>;
  // Cache hit/miss snapshot for this attempt (live-context cache).
  cache?: "hit" | "miss" | "bypass";
  // Active consent flags at time of attempt.
  consent?: Partial<ConsentState>;
  // For "generate" entries: outcome.
  source?: string;
  durationMs?: number;
};

const KEY = "citywallet:debugLog:v1";
const MAX_ENTRIES = 50;

export function getDebugLog(): DebugEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DebugEntry[]) : [];
  } catch {
    return [];
  }
}

export function pushDebug(entry: Omit<DebugEntry, "id" | "timestamp">) {
  if (typeof window === "undefined") return;
  const next: DebugEntry = {
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
  };
  try {
    const list = [next, ...getDebugLog()].slice(0, MAX_ENTRIES);
    window.localStorage.setItem(KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent("citywallet:storage", { detail: { key: KEY } }));
  } catch {
    // ignore
  }
}

export function clearDebugLog() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, "[]");
    window.dispatchEvent(new CustomEvent("citywallet:storage", { detail: { key: KEY } }));
  } catch {
    // ignore
  }
}

export function summarizeContextInputs(ctx: CityContext): DebugEntry["inputs"] {
  return {
    city: ctx.city,
    tempC: ctx.tempC,
    condition: ctx.condition,
    hour: ctx.hour,
    weekday: ctx.weekday,
    density: ctx.nearbyMerchant?.transactionDensity,
    intent: ctx.userIntent,
    merchant: ctx.nearbyMerchant?.name,
  };
}