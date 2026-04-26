import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { fetchLiveContext, clearGeocodeCache } from "../server/live-context";
import type { LiveContextResult } from "../server/live-context";
import { generateOffer } from "@/server/generate-offer";
import { DEFAULT_MERCHANT_RULE, type CityContext, type GeneratedOffer, type NearbyMerchant } from "@/lib/context-types";
import { WorldMapPicker } from "@/components/WorldMapPicker";
import { acceptOffer, dismissOffer, recordOffer, type OfferSignal } from "@/server/offers";
import { composeSignalsClient } from "@/lib/compose-signals";
import {
  addToHistory,
  addToWallet,
  getConsent,
  getHistory,
  getPrivacyMode,
  setPrivacyMode as persistPrivacyMode,
  subscribeStorage,
  toStoredOffer,
  type StoredOffer,
  patchRequestStatus,
  setRequestStatus,
  DEFAULT_REQUEST_STATUS,
} from "@/lib/wallet-storage";
import {
  pushDebug,
  getDebugLog,
  clearDebugLog,
  summarizeContextInputs,
  type DebugEntry,
} from "@/lib/debug-log";

type LiveOffer = {
  id: string;
  merchant: NearbyMerchant;
  offer: GeneratedOffer;
  source: string;
  generatedAt: number;
  token?: string;
  signals?: OfferSignal[];
  txnsPerHour?: number;
};

// Per-merchant generation runtime state — tracks the in-flight 10s window,
// last error/timeout so we can render an accurate countdown + retry button.
type GenState =
  | { kind: "idle" }
  | { kind: "running"; startedAt: number; merchantId: string; merchantName: string }
  | { kind: "done"; merchantId: string; source: string; durationMs: number }
  | { kind: "failed"; merchantId: string; merchantName: string; reason: string; canRetry: boolean };

type Status =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "fetching-context"; city?: string }
  | { kind: "generating"; city: string; total: number; done: number }
  | { kind: "ready"; city: string }
  | { kind: "denied"; reason: string }
  | { kind: "error"; reason: string }
  | { kind: "recomputing"; reason: string };

const QUICK_CITIES: { label: string; lat: number; lon: number; emoji: string }[] = [
  { label: "Berlin", lat: 52.52, lon: 13.405, emoji: "🇩🇪" },
  { label: "Paris", lat: 48.8566, lon: 2.3522, emoji: "🇫🇷" },
  { label: "London", lat: 51.5074, lon: -0.1278, emoji: "🇬🇧" },
  { label: "New York", lat: 40.7128, lon: -74.006, emoji: "🇺🇸" },
  { label: "Tokyo", lat: 35.6762, lon: 139.6503, emoji: "🇯🇵" },
  { label: "Mumbai", lat: 19.076, lon: 72.8777, emoji: "🇮🇳" },
];

function emojiFor(condition: CityContext["condition"], itemHint?: string): string {
  const lower = itemHint?.toLowerCase() ?? "";
  if (lower.includes("coffee") || lower.includes("cappuccino") || lower.includes("café")) return "☕";
  if (lower.includes("ice")) return "🍦";
  if (lower.includes("pizza")) return "🍕";
  if (lower.includes("burger")) return "🍔";
  if (lower.includes("pastry") || lower.includes("croissant") || lower.includes("bake")) return "🥐";
  if (condition === "rain") return "☔";
  if (condition === "snow") return "❄️";
  if (condition === "sunny") return "☀️";
  if (condition === "cold") return "🧣";
  return "✨";
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function signalIcon(kind: OfferSignal["kind"]): string {
  switch (kind) {
    case "weather": return "🌤";
    case "time": return "⏰";
    case "density": return "📉";
    case "distance": return "📍";
    case "event": return "🎉";
    case "intent": return "🧭";
    default: return "✨";
  }
}

export function LiveOffersExperience() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [context, setContext] = useState<CityContext | null>(null);
  const [offers, setOffers] = useState<LiveOffer[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [autoStarted, setAutoStarted] = useState(false);
  const [privacyMode, setPrivacyModeState] = useState(false);
  const [history, setHistory] = useState<StoredOffer[]>([]);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [lastCoords, setLastCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [lastRunAt, setLastRunAt] = useState<number | null>(null);
  const [contextExpiresAt, setContextExpiresAt] = useState<number | null>(null);
  const [contextCacheHit, setContextCacheHit] = useState<boolean | null>(null);
  const [genStates, setGenStates] = useState<Record<string, GenState>>({});
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugLog, setDebugLog] = useState<DebugEntry[]>([]);
  // Latest raw + sanitized geocoding payload from the server, used by the
  // geocoding debug drawer so the user can see exactly what Nominatim
  // returned and what `toLatin` made of it.
  const [geocoding, setGeocoding] = useState<LiveContextResult["geocoding"] | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  // Track failed/timed-out attempts per merchant so the retry button only
  // re-runs generation for cards that actually need it.
  const [failedMerchants, setFailedMerchants] = useState<NearbyMerchant[]>([]);
  const [lastContextSnapshot, setLastContextSnapshot] = useState<CityContext | null>(null);
  const [lastRule, setLastRule] = useState<typeof DEFAULT_MERCHANT_RULE | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [floatingCollapsed, setFloatingCollapsed] = useState(false);
  const cancelRef = useRef(0);

  // Hydrate privacy mode + history from localStorage (client only)
  useEffect(() => {
    setPrivacyModeState(getPrivacyMode());
    setHistory(getHistory());
    setDebugLog(getDebugLog());
    return subscribeStorage(() => {
      setHistory(getHistory());
      setPrivacyModeState(getPrivacyMode());
      setDebugLog(getDebugLog());
    });
  }, []);

  // Tick "now" once a second so the auto-refresh countdown updates
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const visibleOffers = useMemo(
    () => offers.filter((o) => !dismissed.has(o.id)).slice(0, 4),
    [offers, dismissed]
  );

  // Helper that generates a single offer for a merchant. Tracks the per-merchant
  // genStates entry so the UI can show a 10s countdown + retry button. Reused
  // by both the bulk run and the retry button.
  const generateForMerchant = useCallback(
    async (
      m: NearbyMerchant,
      ctx: CityContext,
      densitySignals: Record<string, { txnsPerHour: number; baseline: number }>,
      consent: ReturnType<typeof getConsent> | undefined,
      runId: number
    ): Promise<LiveOffer | null> => {
      const startedAt = Date.now();
      setGenStates((s) => ({
        ...s,
        [m.id]: { kind: "running", startedAt, merchantId: m.id, merchantName: m.name },
      }));
      const merchantContext: CityContext = {
        ...ctx,
        nearbyMerchant: {
          name: m.name,
          category: m.category,
          distanceM: m.distanceM,
          transactionDensity: m.transactionDensity,
          inventoryNote: ctx.nearbyMerchant.inventoryNote,
        },
      };
      const rule = {
        ...DEFAULT_MERCHANT_RULE,
        goal: m.transactionDensity < 0.35 ? "Fill quiet moment" : "Boost average ticket",
        itemHint:
          m.category === "café" ? "warm drinks"
          : m.category === "bakery" ? "fresh pastries"
          : m.category === "ice cream" ? "ice cream"
          : m.category === "bar" || m.category === "pub" ? "house special"
          : "signature item",
      };
      try {
        const result = await generateOffer({ data: { context: merchantContext, rule } });
        if (runId !== cancelRef.current) return null;
        const durationMs = Date.now() - startedAt;
        setGenStates((s) => ({
          ...s,
          [m.id]: { kind: "done", merchantId: m.id, source: result.source, durationMs },
        }));
        // Drop this merchant from the failed list if it had been there.
        setFailedMerchants((list) => list.filter((x) => x.id !== m.id));

        const signals = composeSignalsClient({ merchant: m, context: merchantContext, consent });
        const txnsPerHour = densitySignals?.[m.id]?.txnsPerHour;

        let token: string | undefined;
        try {
          const recorded = await recordOffer({
            data: {
              merchant: m,
              context: {
                city: merchantContext.city,
                locality: merchantContext.locality,
                tempC: merchantContext.tempC,
                condition: merchantContext.condition,
                nearbyMerchant: { transactionDensity: m.transactionDensity },
              },
              signals,
              offer: result.offer,
              source: result.source,
            },
          });
          if (recorded.token) token = recorded.token;
        } catch (recErr) {
          console.warn("recordOffer failed (non-fatal)", recErr);
        }

        const liveOffer: LiveOffer = {
          id: `${m.id}-${Date.now()}`,
          merchant: m,
          offer: result.offer,
          source: result.source,
          generatedAt: Date.now(),
          token,
          signals,
          txnsPerHour,
        };

        addToHistory(
          toStoredOffer({
            id: liveOffer.id,
            offer: result.offer,
            merchant: m,
            context: merchantContext,
          })
        );

        pushDebug({
          kind: "generate",
          summary: `${m.name} → ${result.source} (${durationMs}ms)`,
          inputs: summarizeContextInputs(merchantContext),
          source: result.source,
          durationMs,
        });

        return liveOffer;
      } catch (e) {
        const reason = e instanceof Error ? e.message : "Generation failed";
        setGenStates((s) => ({
          ...s,
          [m.id]: { kind: "failed", merchantId: m.id, merchantName: m.name, reason, canRetry: true },
        }));
        setFailedMerchants((list) =>
          list.some((x) => x.id === m.id) ? list : [...list, m]
        );
        pushDebug({
          kind: "generate",
          summary: `${m.name} → ERROR: ${reason}`,
          inputs: summarizeContextInputs(merchantContext),
          source: "client-error",
          durationMs: Date.now() - startedAt,
        });
        return null;
      }
    },
    []
  );

  const runWithCoords = useCallback(async (lat: number, lon: number, label?: string) => {
    const runId = ++cancelRef.current;
    setOffers([]);
    setDismissed(new Set());
    setContext(null);
    setGenStates({});
    setFailedMerchants([]);
    setStatus({ kind: "fetching-context", city: label });
    setLastCoords({ lat, lon });
    setLastRunAt(Date.now());

    // Read privacy mode at run-time so toggling takes effect on next run
    const isPrivate = typeof window !== "undefined" ? getPrivacyMode() : false;
    // Read granular consent at run-time — same reason. Each flag gates a
    // specific server-side input.
    const consent = typeof window !== "undefined" ? getConsent() : undefined;

    // Mark each request as "running" or "skipped" upfront so the Privacy
    // panel can show per-toggle indicators while requests are in-flight.
    setRequestStatus({
      weather: consent?.weather === false ? "skipped" : "running",
      geocoding: consent?.location === false ? "skipped" : "running",
      overpass: consent?.location === false ? "skipped" : "running",
      intent: consent?.movement === false ? "skipped" : "running",
    });

    try {
      const live = await fetchLiveContext({
        data: {
          lat,
          lon,
          radiusM: 600,
          privacyMode: isPrivate,
          consent: consent
            ? {
                location: consent.location,
                movement: consent.movement,
                weather: consent.weather,
                telemetry: consent.telemetry,
              }
            : undefined,
        },
      });
      if (runId !== cancelRef.current) return;

      // Reflect what actually happened on the server.
      patchRequestStatus({
        weather: live.requestStatus?.weather ?? (consent?.weather === false ? "skipped" : "ran"),
        geocoding: live.requestStatus?.geocoding ?? (consent?.location === false ? "skipped" : "ran"),
        overpass: live.requestStatus?.overpass ?? (consent?.location === false ? "fallback" : "ran"),
        intent: live.requestStatus?.intent ?? (consent?.movement === false ? "skipped" : "ran"),
      });

      setContext(live.context);
      setLastContextSnapshot(live.context);
      setContextExpiresAt(live.expiresAt ?? null);
      setContextCacheHit(live.cached ?? null);
      setGeocoding(live.geocoding ?? null);

      // Record this regeneration attempt in the debug log: exact context
      // inputs used, cache hit/miss, consent + per-request skips.
      pushDebug({
        kind: "context",
        summary: live.cached
          ? `Live context (cache hit, ${Math.round((live.cacheAgeMs ?? 0) / 1000)}s old)`
          : `Live context (fresh fetch)`,
        inputs: summarizeContextInputs(live.context),
        cache: live.cached ? "hit" : "miss",
        consent: consent
          ? {
              location: consent.location,
              movement: consent.movement,
              weather: consent.weather,
              telemetry: consent.telemetry,
            }
          : undefined,
        requestStatus: live.requestStatus,
      });

      const cityName = live.context.city || label || "your city";

      const candidates = (live.merchants ?? []).slice(0, 3);
      // Always have at least one card from primary nearbyMerchant if list empty
      const merchantsToUse: NearbyMerchant[] =
        candidates.length > 0
          ? candidates
          : [
              {
                id: "fallback-1",
                name: live.context.nearbyMerchant.name,
                category: live.context.nearbyMerchant.category,
                distanceM: live.context.nearbyMerchant.distanceM,
                transactionDensity: live.context.nearbyMerchant.transactionDensity,
                inventoryNote: live.context.nearbyMerchant.inventoryNote,
              },
            ];

      setStatus({
        kind: "generating",
        city: cityName,
        total: merchantsToUse.length,
        done: 0,
      });

      let done = 0;
      for (const m of merchantsToUse) {
        if (runId !== cancelRef.current) return;
        const liveOffer = await generateForMerchant(
          m,
          live.context,
          live.densitySignals ?? {},
          consent,
          runId
        );
        if (runId !== cancelRef.current) return;
        if (liveOffer) {
          setOffers((prev) => [liveOffer, ...prev]);
          toast(
            `${emojiFor(live.context.condition, liveOffer.offer.itemName)} ${liveOffer.offer.headline}`,
            {
              description: `${m.name} · ${m.distanceM}m · −${liveOffer.offer.discountPct}%`,
              duration: 6000,
            }
          );
        }

        done += 1;
        setStatus({
          kind: "generating",
          city: cityName,
          total: merchantsToUse.length,
          done,
        });
      }

      if (runId !== cancelRef.current) return;
      setStatus({ kind: "ready", city: cityName });
    } catch (e) {
      if (runId !== cancelRef.current) return;
      patchRequestStatus({
        weather: "failed",
        geocoding: "failed",
        overpass: "failed",
      });
      const msg = e instanceof Error ? e.message : String(e);
      // Detect bundler / module-resolution errors so the user sees an
      // actionable toast instead of a blank screen or generic "failed".
      const isModuleError =
        /Cannot find module|Failed to resolve|Importing binding|is not a function|undefined is not an object|live-context/i
          .test(msg) &&
        // Only treat as module error if it mentions our server module
        /live-context|fetchLiveContext|server\//i.test(msg);
      if (isModuleError) {
        toast.error("Live context module failed to load", {
          description:
            "The dev server may have a stale module graph. Try a hard reload (Cmd/Ctrl+Shift+R). Details: " +
            msg.slice(0, 140),
          duration: 10000,
        });
        pushDebug({
          kind: "context",
          summary: "Module resolution failed for fetchLiveContext",
        });
      }
      setStatus({
        kind: "error",
        reason: msg || "Could not load live context.",
      });
    }
  }, [generateForMerchant]);

  // Retry only the merchants whose previous attempt failed or timed out.
  // The button is disabled when there is nothing to retry.
  const retryFailedGenerations = useCallback(async () => {
    if (failedMerchants.length === 0 || !lastContextSnapshot) return;
    const runId = cancelRef.current; // do NOT bump — keep current run alive
    const consent = typeof window !== "undefined" ? getConsent() : undefined;
    pushDebug({
      kind: "retry",
      summary: `Retrying ${failedMerchants.length} failed offer(s)`,
    });
    for (const m of failedMerchants.slice()) {
      const liveOffer = await generateForMerchant(
        m,
        lastContextSnapshot,
        {},
        consent,
        runId
      );
      if (liveOffer) {
        setOffers((prev) => [liveOffer, ...prev.filter((o) => o.merchant.id !== m.id)]);
      }
    }
  }, [failedMerchants, lastContextSnapshot, generateForMerchant]);

  const requestGeolocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus({
        kind: "denied",
        reason: "Your browser does not support geolocation. Pick a city below to continue.",
      });
      return;
    }
    setStatus({ kind: "locating" });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        runWithCoords(pos.coords.latitude, pos.coords.longitude);
      },
      (err) => {
        const reason =
          err.code === err.PERMISSION_DENIED
            ? "Location access was denied. Pick a city below to see live offers."
            : err.code === err.POSITION_UNAVAILABLE
            ? "Your location is currently unavailable. Pick a city below."
            : err.code === err.TIMEOUT
            ? "Locating you took too long. Pick a city below."
            : "We couldn't read your location. Pick a city below.";
        setStatus({ kind: "denied", reason });
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60_000 }
    );
  }, [runWithCoords]);

  // Auto-start on mount (client only)
  useEffect(() => {
    if (autoStarted) return;
    setAutoStarted(true);
    requestGeolocation();
  }, [autoStarted, requestGeolocation]);

  // Re-run the offer pipeline whenever granular consent changes, so toggles
  // take effect immediately without waiting for the 10-minute refresh.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let lastConsent = JSON.stringify(getConsent());
    return subscribeStorage(() => {
      const next = JSON.stringify(getConsent());
      if (next === lastConsent) return;
      const prev = JSON.parse(lastConsent) as ReturnType<typeof getConsent>;
      const now = JSON.parse(next) as ReturnType<typeof getConsent>;
      const changed = (Object.keys(now) as (keyof typeof now)[]).filter(
        (k) => prev[k] !== now[k]
      );
      lastConsent = next;
      if (lastCoords) {
        // Show a brief "Recomputing offers…" banner so the UI explicitly
        // reflects that fresh offers are being generated for the new
        // consent state.
        const label = changed
          .map((k) => `${k} ${now[k] ? "on" : "off"}`)
          .join(" · ");
        setStatus({
          kind: "recomputing",
          reason: `Consent changed (${label || "signals updated"}) — recomputing offers with the new inputs…`,
        });
        runWithCoords(lastCoords.lat, lastCoords.lon);
      } else {
        // No coords yet — at least reset the request status so the per-toggle
        // indicators show "skipped" for newly-disabled signals.
        setRequestStatus({
          ...DEFAULT_REQUEST_STATUS,
          weather: now.weather ? "idle" : "skipped",
          geocoding: now.location ? "idle" : "skipped",
          overpass: now.location ? "idle" : "skipped",
          intent: now.movement ? "idle" : "skipped",
        });
      }
    });
  }, [lastCoords, runWithCoords]);

  // TTL-based auto-refresh: schedule a refresh ~30 s before the live context
  // TTL expires. This keeps weather + merchant density fresh without hammering
  // upstream APIs and without making the user clear the cache.
  const REFRESH_LEAD_MS = 30 * 1000;
  useEffect(() => {
    if (!lastCoords || !contextExpiresAt) return;
    const delay = Math.max(1000, contextExpiresAt - REFRESH_LEAD_MS - Date.now());
    const timeoutId = window.setTimeout(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (
        status.kind === "locating" ||
        status.kind === "fetching-context" ||
        status.kind === "generating"
      ) {
        return;
      }
      pushDebug({
        kind: "refresh",
        summary: "TTL-driven refresh (30s before expiry)",
      });
      runWithCoords(lastCoords.lat, lastCoords.lon);
    }, delay);
    return () => window.clearTimeout(timeoutId);
  }, [lastCoords, contextExpiresAt, status.kind, runWithCoords]);

  // Time until the next scheduled TTL refresh (for the visible countdown).
  const nextRefreshInMs = contextExpiresAt
    ? Math.max(0, contextExpiresAt - REFRESH_LEAD_MS - now)
    : null;

  const handleSaveToWallet = useCallback((o: LiveOffer) => {
    addToWallet(
      toStoredOffer({
        id: o.id,
        offer: o.offer,
        merchant: o.merchant,
        context,
        token: o.token,
      })
    );
    toast.success(`Saved to wallet · ${o.merchant.name}`, {
      description: "Open Wallet to redeem any time.",
    });
  }, [context]);

  const handleClaim = useCallback((o: LiveOffer) => {
    handleSaveToWallet(o);
    if (o.token) {
      acceptOffer({ data: { token: o.token } }).catch((e) => console.warn("acceptOffer failed", e));
    }
  }, [handleSaveToWallet]);

  const togglePrivacy = useCallback(() => {
    const next = !privacyMode;
    setPrivacyModeState(next);
    persistPrivacyMode(next);
    toast(next ? "Anonymized mode on" : "Anonymized mode off", {
      description: next
        ? "Coordinates are not echoed back. Only weather + nearby café names are used."
        : "Full live context is used (still no personal data is stored).",
    });
  }, [privacyMode]);

  // Clear the server-side live-context cache and immediately re-run with the
  // last coords so the next response comes from a fresh reverse-geocode +
  // weather + Overpass call (no cache).
  const handleClearGeocodeCache = useCallback(async () => {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      const r = await clearGeocodeCache();
      pushDebug({
        kind: "refresh",
        summary: `Geocode cache cleared (${r?.cleared ?? 0} entries)`,
        cache: "bypass",
      });
      toast.success("Geocode cache cleared", {
        description: `${r?.cleared ?? 0} entr${(r?.cleared ?? 0) === 1 ? "y" : "ies"} dropped. Re-fetching live context…`,
      });
      if (lastCoords) {
        await runWithCoords(lastCoords.lat, lastCoords.lon);
      }
    } catch (e) {
      toast.error("Could not clear cache", {
        description: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setClearingCache(false);
    }
  }, [clearingCache, lastCoords, runWithCoords]);

  const isWorking =
    status.kind === "locating" ||
    status.kind === "fetching-context" ||
    status.kind === "generating" ||
    status.kind === "recomputing";

  return (
    <section className="relative overflow-hidden border-b border-border/60 bg-gradient-to-b from-background via-secondary/30 to-background">
      <div className="absolute inset-0 bg-gradient-glow opacity-40" aria-hidden />
      <div className="relative mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-card">
              <span className="h-2 w-2 rounded-full bg-success animate-pulse-ring" aria-hidden />
              <span className="hidden sm:inline">Live · uses your real location, weather & nearby cafés</span>
              <span className="sm:hidden">Live · location + weather</span>
            </div>
            <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              {status.kind === "ready" || status.kind === "generating" || status.kind === "fetching-context"
                ? <>Offers for you in <span className="bg-gradient-brand bg-clip-text text-transparent">{(status as any).city ?? context?.city ?? "your city"}</span></>
                : <>See offers <span className="bg-gradient-brand bg-clip-text text-transparent">in your city</span> right now</>}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              We detect your context — temperature, time of day, real cafés around you — and the AI writes a brand-new offer for each one. Cards pop up as they're ready.
            </p>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
            <button
              onClick={requestGeolocation}
              disabled={isWorking}
              className="col-span-2 inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-brand px-4 py-2.5 text-sm font-medium text-brand-foreground shadow-elevated transition hover:opacity-95 active:scale-[0.98] disabled:opacity-60 sm:col-span-1 sm:py-2"
            >
              {isWorking ? "Loading…" : "📍 Use my location"}
            </button>
            <button
              onClick={() => setShowMapPicker((v) => !v)}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-secondary active:scale-[0.98] sm:py-2"
              aria-pressed={showMapPicker}
            >
              🗺️ {showMapPicker ? "Hide map" : "Pick on map"}
            </button>
            <button
              onClick={togglePrivacy}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium transition active:scale-[0.98] sm:py-2 ${
                privacyMode
                  ? "border-success/40 bg-success/10 text-success hover:bg-success/15"
                  : "border-border bg-card text-foreground hover:bg-secondary"
              }`}
              aria-pressed={privacyMode}
              title="Toggle anonymized live context"
            >
              <span className="sm:hidden">🛡️ {privacyMode ? "On" : "Off"}</span>
              <span className="hidden sm:inline">{privacyMode ? "🛡️ Anonymized: on" : "🛡️ Anonymized: off"}</span>
            </button>
            <Link
              to="/demo"
              className="col-span-2 inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium text-foreground transition hover:bg-secondary active:scale-[0.98] sm:col-span-1 sm:py-2"
            >
              Full demo →
            </Link>
          </div>
        </div>

        {/* Status / context strip */}
        <div className="mt-6 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <StatusCard
            label="Status"
            value={
              status.kind === "idle" ? "Tap the button" :
              status.kind === "locating" ? "Locating you…" :
              status.kind === "fetching-context" ? "Reading live context…" :
              status.kind === "recomputing" ? "Recomputing offers…" :
              status.kind === "generating" ? `Generating ${status.done}/${status.total}…` :
              status.kind === "ready" ? `${offers.length} offer${offers.length === 1 ? "" : "s"} ready` :
              status.kind === "denied" ? "Location blocked" :
              "Error"
            }
            tone={status.kind === "ready" ? "success" : status.kind === "denied" || status.kind === "error" ? "warn" : "default"}
          />
          <StatusCard
            label="City"
            value={context?.city ?? (status.kind === "denied" ? "—" : "Detecting…")}
            sub={context?.locality}
          />
          <StatusCard
            label="Weather"
            value={context ? `${context.tempC}°C · ${context.condition}` : "—"}
          />
          <StatusCard
            label="Time"
            value={context ? `${context.weekday} ${String(context.hour).padStart(2, "0")}:00` : "—"}
          />
        </div>

        {/* Resolved city preview — shows the toLatin-cleaned English city
            name so the user can confirm we picked the right place (e.g.
            "Bahawalpur" instead of "ضلع بہاولپور") and re-run the offer
            pipeline against it. Hidden until we actually have a city. */}
        {context?.city && context.city !== "your city" && context.city !== "your area" && (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-brand/30 bg-brand-soft/60 px-4 py-3 text-sm text-foreground shadow-card sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-brand">
                Resolved city (English)
              </p>
              <p className="mt-0.5 truncate font-display text-lg font-semibold text-foreground">
                📍 {context.city}
                {context.locality && (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    · {context.locality}
                  </span>
                )}
              </p>
              {geocoding?.picked?.city && geocoding.picked.city !== context.city && (
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Original: <span className="font-mono">{geocoding.picked.city}</span> → sanitized to{" "}
                  <span className="font-mono">{context.city}</span>
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                if (!lastCoords) return;
                runWithCoords(lastCoords.lat, lastCoords.lon, context.city);
              }}
              disabled={!lastCoords || isWorking}
              className="shrink-0 rounded-md bg-gradient-brand px-3 py-2 text-xs font-semibold text-brand-foreground shadow-elevated hover:opacity-95 active:scale-[0.98] disabled:opacity-60"
            >
              ✓ Use this city
            </button>
          </div>
        )}

        {/* Auto-refresh + privacy explainer strip */}
        {(lastRunAt || privacyMode) && (
          <div className="mt-4 flex flex-col gap-2 rounded-xl border border-border bg-card/80 px-3 py-2 text-[11px] text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-2 w-2 rounded-full bg-success animate-pulse-ring" aria-hidden />
              <span>
                <span className="hidden sm:inline">Auto-refresh every 10 min</span>
                <span className="sm:hidden">Auto-refresh 10 min</span>
                {nextRefreshInMs !== null && (
                  <>
                    {" · next in "}
                    <span className="font-mono text-foreground">{formatCountdown(nextRefreshInMs)}</span>
                  </>
                )}
              </span>
            </div>
            {privacyMode && (
              <span className="text-success">
                <span className="hidden sm:inline">🛡️ Anonymized · only weather, time & nearby café names are used. No coordinates returned.</span>
                <span className="sm:hidden">🛡️ Anonymized mode active</span>
              </span>
            )}
          </div>
        )}

        {/* Map-based picker (fallback / always-available) */}
        {showMapPicker && (
          <div className="mt-6 rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-sm font-semibold">Pick a location on the map</p>
              <button
                onClick={() => setShowMapPicker(false)}
                className="rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground hover:bg-secondary"
              >
                Close
              </button>
            </div>
            <WorldMapPicker
              initial={lastCoords}
              onPick={({ lat, lon, label }) => {
                setShowMapPicker(false);
                runWithCoords(lat, lon, label);
              }}
            />
          </div>
        )}

        {/* Denied / error fallback: city picker */}
        {(status.kind === "denied" || status.kind === "error") && (
          <div className="mt-6 rounded-xl border border-border bg-card p-5 shadow-card">
            <p className="text-sm text-foreground">{(status as any).reason}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Pick a city below — or click anywhere on the world map to drop a pin.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {QUICK_CITIES.map((c) => (
                <button
                  key={c.label}
                  onClick={() => runWithCoords(c.lat, c.lon, c.label)}
                  className="rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                >
                  {c.emoji} {c.label}
                </button>
              ))}
              <button
                onClick={() => setShowMapPicker(true)}
                className="rounded-full border border-brand/40 bg-brand-soft px-3 py-1.5 text-xs font-medium text-brand hover:opacity-90"
              >
                🗺️ Open world map
              </button>
            </div>
            <div className="mt-4">
              <WorldMapPicker
                initial={lastCoords}
                onPick={({ lat, lon, label }) => runWithCoords(lat, lon, label)}
              />
            </div>
          </div>
        )}

        {/* Inline feed of offer cards */}
        <div className="mt-8">
          {status.kind === "recomputing" && (
            <div
              className="mb-4 flex items-center gap-3 rounded-xl border border-brand/30 bg-brand-soft px-4 py-3 text-sm text-brand shadow-card"
              role="status"
              aria-live="polite"
            >
              <span className="relative inline-flex h-3 w-3">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-60" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-brand" />
              </span>
              <span className="font-medium">{status.reason}</span>
            </div>
          )}

          {/* Per-merchant generation progress (10s countdown) */}
          {Object.values(genStates).some((g) => g.kind === "running") && (
            <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {Object.values(genStates)
                .filter((g): g is Extract<GenState, { kind: "running" }> => g.kind === "running")
                .map((g) => {
                  const elapsed = now - g.startedAt;
                  const pct = Math.min(100, Math.round((elapsed / 10_000) * 100));
                  const secLeft = Math.max(0, Math.ceil((10_000 - elapsed) / 1000));
                  return (
                    <div
                      key={g.merchantId}
                      className="rounded-xl border border-border bg-card p-3 shadow-card"
                      role="status"
                      aria-live="polite"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="truncate font-medium text-foreground">
                          ✨ Generating · {g.merchantName}
                        </span>
                        <span className="font-mono text-muted-foreground">{secLeft}s</span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                        <div
                          className="h-full bg-gradient-brand transition-[width] duration-500 ease-out"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {/* Retry banner — only visible when there are failed/timed-out attempts. */}
          {failedMerchants.length > 0 && (
            <div className="mb-4 flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground shadow-card sm:flex-row sm:items-center sm:justify-between">
              <span>
                ⚠️ {failedMerchants.length} offer{failedMerchants.length === 1 ? "" : "s"} failed or
                timed out. The card{failedMerchants.length === 1 ? "" : "s"} above show the fallback.
              </span>
              <button
                onClick={retryFailedGenerations}
                disabled={Object.values(genStates).some((g) => g.kind === "running")}
                className="self-start rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated hover:opacity-95 active:scale-[0.98] disabled:opacity-60 sm:self-auto"
              >
                🔁 Retry generation
              </button>
            </div>
          )}

          {visibleOffers.length === 0 && status.kind === "generating" && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: status.total }).map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          )}
          {visibleOffers.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visibleOffers.map((o) => (
                <OfferCard
                  key={o.id}
                  liveOffer={o}
                  context={context}
                  onDismiss={() => setDismissed((s) => new Set(s).add(o.id))}
                  onClaim={() => handleClaim(o)}
                  onSave={() => handleSaveToWallet(o)}
                />
              ))}
            </div>
          )}
        </div>

        {/* Privacy explainer (always visible — short) */}
        <details className="mt-6 rounded-xl border border-border bg-card/60 p-4 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-display text-sm font-semibold text-foreground">
            What data is used? 🔍
          </summary>
          <div className="mt-3 space-y-2">
            <p>
              <strong className="text-foreground">Always used:</strong> approximate coordinates (sent once to fetch weather + nearby café names from public APIs), the current weather and local time, and the names of public places near you from OpenStreetMap.
            </p>
            <p>
              <strong className="text-foreground">Never used:</strong> your name, contacts, payment info, or browsing history. We don't store your coordinates server-side.
            </p>
            <p>
              <strong className="text-foreground">Anonymized mode:</strong> when on, your coordinates are not echoed back in any response payload and only the resolved city name + weather are kept in memory for the AI prompt. Saved offers and history live only on this device.
            </p>
          </div>
        </details>

        {/* Debug drawer — exact context inputs + cache + skips per attempt. */}
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDebugOpen((v) => !v)}
              className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              aria-expanded={debugOpen}
            >
              🪲 {debugOpen ? "Hide debug" : "Show debug"}
              <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">
                {debugLog.length}
              </span>
              {contextCacheHit !== null && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    contextCacheHit ? "bg-success/15 text-success" : "bg-brand-soft text-brand"
                  }`}
                >
                  {contextCacheHit ? "cache hit" : "cache miss"}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleClearGeocodeCache}
              disabled={clearingCache || isWorking}
              title="Drop the server-side live-context cache so the next request re-runs reverse geocoding"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-60"
            >
              🧹 {clearingCache ? "Clearing…" : "Clear geocode cache"}
            </button>
          </div>
          {debugOpen && (
            <DebugDrawer
              entries={debugLog}
              geocoding={geocoding}
              onClear={() => { clearDebugLog(); setDebugLog([]); }}
            />
          )}
        </div>

        {/* Offer history */}
        {history.length > 0 && (
          <div className="mt-8 rounded-xl border border-border bg-card p-5 shadow-card">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">History</p>
                <h3 className="mt-1 font-display text-lg font-semibold">Previously generated offers</h3>
              </div>
              <Link
                to="/wallet"
                className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
              >
                View wallet →
              </Link>
            </div>
            <ul className="mt-4 divide-y divide-border">
              {history.slice(0, 8).map((h) => (
                <HistoryRow
                  key={h.id}
                  item={h}
                  onReclaim={() => {
                    addToWallet(h);
                    toast.success(`Re-claimed · ${h.merchant.name}`, {
                      description: "Saved to wallet again.",
                    });
                  }}
                />
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Floating popup stack (bottom-right) */}
      <div
        className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex flex-col gap-2 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[360px] sm:gap-3"
        aria-live="polite"
      >
        {visibleOffers.length > 0 && (
          <>
            {/* Compact toggle: lets users hide popups on small screens so they don't cover content */}
            <div className="pointer-events-auto flex items-center justify-end">
              <button
                type="button"
                onClick={() => setFloatingCollapsed((v) => !v)}
                className="rounded-full border border-border bg-card/95 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-card backdrop-blur-md hover:text-foreground"
                aria-expanded={!floatingCollapsed}
              >
                {floatingCollapsed
                  ? `Show ${Math.min(visibleOffers.length, 3)} live offer${visibleOffers.length === 1 ? "" : "s"} ↑`
                  : "Hide popups ↓"}
              </button>
            </div>
            {!floatingCollapsed &&
              visibleOffers.slice(0, 3).map((o, i) => (
                <div
                  key={`float-${o.id}`}
                  // On mobile, show only the first popup to keep the screen usable
                  className={i > 0 ? "hidden sm:block" : undefined}
                >
                  <FloatingOffer
                    liveOffer={o}
                    context={context}
                    stackIndex={i}
                    onDismiss={() => setDismissed((s) => new Set(s).add(o.id))}
                  />
                </div>
              ))}
          </>
        )}
      </div>
    </section>
  );
}

function StatusCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "success" | "warn" | "default";
}) {
  const toneCls =
    tone === "success" ? "text-success" :
    tone === "warn" ? "text-warning" :
    "text-foreground";
  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-card">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-base font-semibold ${toneCls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function SkeletonCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-center justify-between">
        <div className="h-8 w-8 rounded-full bg-secondary" />
        <div className="h-5 w-12 rounded-full bg-secondary" />
      </div>
      <div className="mt-4 h-5 w-3/4 rounded bg-secondary" />
      <div className="mt-2 h-4 w-2/3 rounded bg-secondary" />
      <div className="mt-5 h-9 w-full rounded-lg bg-secondary" />
    </div>
  );
}

function OfferCard({
  liveOffer,
  context,
  onDismiss,
  onClaim,
  onSave,
}: {
  liveOffer: LiveOffer;
  context: CityContext | null;
  onDismiss: () => void;
  onClaim: () => void;
  onSave: () => void;
}) {
  const { offer, merchant } = liveOffer;
  const emoji = emojiFor(context?.condition ?? "warm", offer.itemName);
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-card transition hover:shadow-elevated">
      <div className="flex items-start justify-between">
        <div className="text-3xl" aria-hidden>{offer.emoji || emoji}</div>
        <div className="flex items-center gap-1.5">
          <SourceBadge source={liveOffer.source} />
          <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
            −{offer.discountPct}%
          </span>
        </div>
      </div>
      <h3 className="mt-3 font-display text-lg font-semibold leading-tight text-foreground">
        {offer.headline}
      </h3>
      <p className="mt-2 text-sm text-muted-foreground">{offer.body}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">{merchant.name}</span>
        <span>· {merchant.category}</span>
        <span>· {merchant.distanceM}m</span>
        <span>· valid {offer.validForMinutes} min</span>
        {typeof liveOffer.txnsPerHour === "number" && (
          <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-foreground">
            Payone · ~{liveOffer.txnsPerHour} txn/h
          </span>
        )}
      </div>
      {liveOffer.signals && liveOffer.signals.length > 0 && (
        <div className="mt-3 rounded-lg border border-border bg-secondary/40 p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
            Why this offer right now
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {liveOffer.signals.map((s) => (
              <li
                key={s.kind}
                title={s.detail}
                className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-foreground"
              >
                {signalIcon(s.kind)} {s.label}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <span className="font-display text-base font-semibold text-foreground">€{offer.priceAfter.toFixed(2)}</span>
          <span className="ml-2 text-xs text-muted-foreground line-through">€{offer.priceBefore.toFixed(2)}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onSave}
            className="rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-foreground hover:bg-secondary active:scale-[0.98]"
            title="Save to wallet"
          >
            👛 Save
          </button>
          <button
            onClick={() => {
              onClaim();
              onDismiss();
            }}
            className="rounded-md bg-gradient-brand px-3.5 py-2 text-xs font-semibold text-brand-foreground shadow-elevated hover:opacity-95 active:scale-[0.98]"
          >
            {offer.cta || "Claim"}
          </button>
        </div>
      </div>
      <p className="mt-3 text-[10px] text-muted-foreground/80">{offer.reason}</p>
    </div>
  );
}

function HistoryRow({
  item,
  onReclaim,
}: {
  item: StoredOffer;
  onReclaim: () => void;
}) {
  const when = new Date(item.generatedAt);
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="truncate font-display text-sm font-semibold text-foreground">
          {item.offer.emoji ? `${item.offer.emoji} ` : ""}{item.offer.headline}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {item.merchant.name} · {item.merchant.distanceM}m · −{item.offer.discountPct}%
          {item.city ? ` · ${item.city}` : ""}
        </p>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
        <span className="text-[11px] text-muted-foreground">
          {when.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
        </span>
        <button
          onClick={onReclaim}
          className="rounded-md bg-gradient-brand px-3 py-1.5 text-[11px] font-semibold text-brand-foreground shadow-elevated active:scale-[0.98]"
        >
          Re-claim
        </button>
      </div>
    </li>
  );
}

function FloatingOffer({
  liveOffer,
  context,
  stackIndex,
  onDismiss,
}: {
  liveOffer: LiveOffer;
  context: CityContext | null;
  stackIndex: number;
  onDismiss: () => void;
}) {
  const { offer, merchant } = liveOffer;
  const emoji = emojiFor(context?.condition ?? "warm", offer.itemName);
  return (
    <div
      className="pointer-events-auto rounded-2xl border border-border bg-card/95 p-4 shadow-elevated backdrop-blur-md animate-float-up"
      style={{ transform: `translateY(${stackIndex * -2}px)` }}
    >
      <div className="flex items-start gap-3">
        <div className="text-2xl" aria-hidden>{offer.emoji || emoji}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate font-display text-sm font-semibold text-foreground">
              {merchant.name}
            </p>
            <span className="rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">
              −{offer.discountPct}%
            </span>
          </div>
          <p className="mt-1 line-clamp-2 text-sm text-foreground">{offer.headline}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {merchant.distanceM}m · valid {offer.validForMinutes} min
          </p>
          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={() => {
                toast.success(`Claimed at ${merchant.name}`);
                onDismiss();
              }}
              className="rounded-md bg-gradient-brand px-2.5 py-1 text-[11px] font-semibold text-brand-foreground shadow-elevated"
            >
              {offer.cta || "Claim"}
            </button>
            <button
              onClick={onDismiss}
              className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-secondary"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ===== Source badge =====
// Translates the raw source string from the offer engine into a friendly
// label so the user can see whether a card came from the AI or a fallback.
function SourceBadge({ source }: { source: string }) {
  const map: Record<string, { label: string; cls: string; title: string }> = {
    ai: { label: "✨ AI", cls: "bg-brand-soft text-brand", title: "Generated live by the AI gateway" },
    timeout: { label: "⏱ Fallback", cls: "bg-warning/15 text-warning", title: "AI gateway timed out after 10s — using fallback offer" },
    "rate-limited": { label: "🚦 Fallback", cls: "bg-warning/15 text-warning", title: "AI gateway rate-limited — using fallback offer" },
    credits: { label: "💳 Fallback", cls: "bg-warning/15 text-warning", title: "AI credits exhausted — using fallback offer" },
    "ai-error": { label: "⚠️ Fallback", cls: "bg-warning/15 text-warning", title: "AI gateway error — using fallback offer" },
    "no-tool-call": { label: "⚠️ Fallback", cls: "bg-warning/15 text-warning", title: "AI returned no tool call — using fallback offer" },
    "fallback-no-key": { label: "🔑 Fallback", cls: "bg-warning/15 text-warning", title: "AI key not configured — using fallback offer" },
    exception: { label: "⚠️ Fallback", cls: "bg-warning/15 text-warning", title: "AI gateway threw — using fallback offer" },
  };
  const entry = map[source] ?? { label: source, cls: "bg-secondary text-foreground", title: `Source: ${source}` };
  return (
    <span
      title={entry.title}
      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${entry.cls}`}
    >
      {entry.label}
    </span>
  );
}

// ===== Debug drawer =====
// Renders a chronological log of every regeneration attempt. Each entry shows
// the exact context inputs the engine saw, whether it hit the live-context
// cache, and which consent-gated requests were skipped.
function DebugDrawer({
  entries,
  geocoding,
  onClear,
}: {
  entries: DebugEntry[];
  geocoding?: LiveContextResult["geocoding"] | null;
  onClear: () => void;
}) {
  return (
    <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-card">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">
          Debug · regeneration log
        </p>
        <button
          onClick={onClear}
          className="rounded-md border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground hover:bg-secondary"
        >
          Clear
        </button>
      </div>

      {/* Geocoding panel — exposes the raw Nominatim response fields the
          server actually saw plus the toLatin-sanitized values so we can
          debug "wrong city" issues without round-tripping the API. */}
      {geocoding && (
        <details className="mb-3 rounded-md border border-border bg-background/50 p-2.5 text-[11px]" open>
          <summary className="cursor-pointer font-display text-[11px] font-semibold uppercase tracking-widest text-brand">
            🛰 Geocoding (raw + sanitized)
          </summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                Picked (raw from Nominatim)
              </p>
              <p className="mt-0.5 font-mono text-foreground">
                city: {geocoding.picked?.city ?? "—"}
              </p>
              <p className="font-mono text-foreground">
                locality: {geocoding.picked?.locality ?? "—"}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                Sanitized (toLatin output)
              </p>
              <p className="mt-0.5 font-mono text-foreground">
                city: {geocoding.sanitized?.city || "—"}
              </p>
              <p className="font-mono text-foreground">
                locality: {geocoding.sanitized?.locality || "—"}
              </p>
            </div>
          </div>
          {geocoding.raw?.namedetails && Object.keys(geocoding.raw.namedetails).length > 0 && (
            <div className="mt-2">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                namedetails
              </p>
              <pre className="mt-0.5 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-secondary/40 p-2 font-mono text-[10px] text-foreground">
                {JSON.stringify(geocoding.raw.namedetails, null, 2)}
              </pre>
            </div>
          )}
          {geocoding.raw?.address && Object.keys(geocoding.raw.address).length > 0 && (
            <div className="mt-2">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                address
              </p>
              <pre className="mt-0.5 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-secondary/40 p-2 font-mono text-[10px] text-foreground">
                {JSON.stringify(geocoding.raw.address, null, 2)}
              </pre>
            </div>
          )}
        </details>
      )}

      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No regeneration attempts yet. Toggle a consent switch or pick a city to see live entries.
        </p>
      ) : (
        <ul className="max-h-[360px] space-y-2 overflow-y-auto pr-1">
          {entries.map((e) => (
            <li
              key={e.id}
              className="rounded-md border border-border bg-background/50 p-2.5 text-[11px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {e.kind === "context" && "🛰 "}
                  {e.kind === "generate" && "✨ "}
                  {e.kind === "refresh" && "🔄 "}
                  {e.kind === "retry" && "🔁 "}
                  {e.kind === "consent" && "🔐 "}
                  {e.kind === "redeem" && "🎟 "}
                  {e.summary}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {new Date(e.timestamp).toLocaleTimeString()}
                </span>
              </div>
              {(e.inputs || e.cache || e.requestStatus || e.consent) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                  {e.cache && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 font-medium ${
                        e.cache === "hit" ? "bg-success/15 text-success" : "bg-brand-soft text-brand"
                      }`}
                    >
                      cache: {e.cache}
                    </span>
                  )}
                  {e.inputs?.tempC !== undefined && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      🌡 {e.inputs.tempC}°C · {e.inputs.condition}
                    </span>
                  )}
                  {e.inputs?.hour !== undefined && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      🕒 {e.inputs.weekday} {String(e.inputs.hour).padStart(2, "0")}:00
                    </span>
                  )}
                  {e.inputs?.density !== undefined && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      📉 density {(e.inputs.density * 100).toFixed(0)}%
                    </span>
                  )}
                  {e.inputs?.intent && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      🧭 {e.inputs.intent}
                    </span>
                  )}
                  {e.inputs?.merchant && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      🏪 {e.inputs.merchant}
                    </span>
                  )}
                  {e.inputs?.token && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono">
                      🎟 {e.inputs.token}
                    </span>
                  )}
                  {e.inputs?.status && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.5">
                      status: {e.inputs.status}
                    </span>
                  )}
                  {e.inputs?.outcome && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 ${
                        e.inputs.outcome === "ok"
                          ? "bg-success/15 text-success"
                          : /skipped|cancelled/.test(e.inputs.outcome)
                          ? "bg-muted text-muted-foreground"
                          : /failed|error|exception|not-found/.test(e.inputs.outcome)
                          ? "bg-warning/15 text-warning"
                          : "bg-brand-soft text-brand"
                      }`}
                    >
                      {e.inputs.outcome}
                      {e.inputs.skippedReason ? ` · ${e.inputs.skippedReason}` : ""}
                    </span>
                  )}
                  {e.inputs?.error && (
                    <span className="w-full break-words rounded-md bg-warning/10 px-1.5 py-0.5 text-warning">
                      {e.inputs.error}
                    </span>
                  )}
                  {e.source && (
                    <span className="rounded-full bg-brand-soft px-1.5 py-0.5 text-brand">
                      source: {e.source}
                      {typeof e.durationMs === "number" && ` · ${e.durationMs}ms`}
                    </span>
                  )}
                  {e.requestStatus &&
                    Object.entries(e.requestStatus).map(([k, v]) => (
                      <span
                        key={k}
                        className={`rounded-full px-1.5 py-0.5 ${
                          v === "skipped"
                            ? "bg-muted text-muted-foreground"
                            : v === "failed"
                            ? "bg-warning/15 text-warning"
                            : v === "fallback"
                            ? "bg-brand-soft text-brand"
                            : "bg-success/10 text-success"
                        }`}
                      >
                        {k}: {v}
                      </span>
                    ))}
                  {e.consent &&
                    Object.entries(e.consent).map(([k, v]) => (
                      <span
                        key={`c-${k}`}
                        className={`rounded-full px-1.5 py-0.5 ${
                          v ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {k}: {v ? "on" : "off"}
                      </span>
                    ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}