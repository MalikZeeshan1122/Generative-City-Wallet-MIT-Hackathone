import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import { PhoneFrame } from "@/routes/index";
import {
  STUTTGART_DEFAULT,
  DEFAULT_MERCHANT_RULE,
  type CityContext,
  type GeneratedOffer,
  type MerchantRule,
} from "@/lib/context-types";
import { generateOffer } from "@/server/generate-offer";
import { fetchLiveContext } from "../server/live-context";

export const Route = createFileRoute("/demo")({
  head: () => ({
    meta: [
      { title: "Live demo — City Wallet" },
      { name: "description", content: "Watch the context layer detect the moment and the AI write a brand-new offer in real time. Then redeem it." },
      { property: "og:title", content: "City Wallet — Live demo" },
      { property: "og:description", content: "Context → generated offer → simulated checkout. The full loop." },
    ],
  }),
  component: Demo,
  errorComponent: DemoErrorFallback,
});

function DemoErrorFallback({ error, reset }: { error: Error; reset: () => void }) {
  const [copied, setCopied] = useState(false);
  const isReferenceError = error?.name === "ReferenceError";

  async function copyDetails() {
    const details = [
      `# City Wallet /demo — runtime error`,
      `Time: ${new Date().toISOString()}`,
      typeof window !== "undefined" ? `URL: ${window.location.href}` : "",
      typeof navigator !== "undefined" ? `UserAgent: ${navigator.userAgent}` : "",
      ``,
      `Error: ${error?.name ?? "Error"}: ${error?.message ?? "(no message)"}`,
      ``,
      `Stack:`,
      error?.stack ?? "(no stack)",
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      if (typeof window !== "undefined") window.prompt("Copy these error details:", details);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-16">
        <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6 shadow-card">
          <p className="font-display text-xs font-semibold uppercase tracking-widest text-destructive">
            Demo crashed
          </p>
          <h1 className="mt-2 font-display text-2xl font-semibold text-foreground">
            Something went wrong while rendering the live demo.
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {isReferenceError
              ? "A code reference is missing — usually a helper that wasn't defined before it was used. The error details below help us pinpoint and fix it."
              : "We caught the error before the whole app went down. You can retry, or copy the technical details and share them with us."}
          </p>
          <pre className="mt-4 max-h-48 overflow-auto rounded-lg border border-border bg-background p-3 text-[11px] leading-snug text-foreground">
{`${error?.name ?? "Error"}: ${error?.message ?? "(no message)"}`}
          </pre>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => reset()}
              className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated hover:opacity-95"
            >
              Retry
            </button>
            <button
              onClick={copyDetails}
              className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
            >
              {copied ? "Copied ✓" : "Copy error details"}
            </button>
            <a
              href="/"
              className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary"
            >
              Back home
            </a>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

type Stage = "idle" | "notification" | "card" | "checkout" | "scanned" | "done";

const QUICK_CITIES: { label: string; lat: number; lon: number }[] = [
  { label: "Stuttgart", lat: 48.7758, lon: 9.1829 },
  { label: "Berlin", lat: 52.5200, lon: 13.4050 },
  { label: "Munich", lat: 48.1351, lon: 11.5820 },
  { label: "Hamburg", lat: 53.5511, lon: 9.9937 },
  { label: "Cologne", lat: 50.9375, lon: 6.9603 },
  { label: "Frankfurt", lat: 50.1109, lon: 8.6821 },
];

const LAST_CITY_KEY = "citywallet:lastCity:v1";
const LAST_SEARCH_KEY = "citywallet:lastSearch:v1";

type CitySource = "quick" | "search" | "gps" | "url";
type SavedCity = { label: string; lat: number; lon: number; source?: CitySource; query?: string };
type SavedSearch = { query: string; source: CitySource; savedAt: number };

function loadSavedSearch(): SavedSearch | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_SEARCH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.query === "string" && typeof parsed.source === "string") {
      return parsed as SavedSearch;
    }
  } catch {}
  return null;
}

function persistSearch(s: SavedSearch) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(LAST_SEARCH_KEY, JSON.stringify(s)); } catch {}
}

function loadSavedCity(): SavedCity | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(LAST_CITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.label === "string" &&
      typeof parsed.lat === "number" &&
      typeof parsed.lon === "number"
    ) {
      return parsed as SavedCity;
    }
  } catch {}
  return null;
}

function persistCity(c: SavedCity) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(LAST_CITY_KEY, JSON.stringify(c)); } catch {}
}

// In-memory cache for live context per city, with TTL.
const CONTEXT_TTL_MS = 5 * 60 * 1000; // 5 minutes
type CachedContext = {
  expiresAt: number;
  value: Awaited<ReturnType<typeof fetchLiveContext>>;
};
const contextCache = new Map<string, CachedContext>();
const cacheStats = { hits: 0, misses: 0, lastFetchAt: 0 as number, lastFetchKey: "" };
const cacheListeners = new Set<() => void>();
function notifyCacheListeners() { cacheListeners.forEach((fn) => { try { fn(); } catch {} }); }

function cacheKey(lat: number, lon: number) {
  return `${lat.toFixed(3)},${lon.toFixed(3)}`;
}
async function getLiveContextCached(lat: number, lon: number) {
  const key = cacheKey(lat, lon);
  const hit = contextCache.get(key);
  const now = Date.now();
  if (hit && hit.expiresAt > now) {
    cacheStats.hits += 1;
    notifyCacheListeners();
    return { value: hit.value, fromCache: true as const };
  }
  const value = await fetchLiveContext({ data: { lat, lon } });
  contextCache.set(key, { expiresAt: now + CONTEXT_TTL_MS, value });
  cacheStats.misses += 1;
  cacheStats.lastFetchAt = now;
  cacheStats.lastFetchKey = key;
  notifyCacheListeners();
  return { value, fromCache: false as const };
}

function clearContextCache() {
  contextCache.clear();
  notifyCacheListeners();
}

function getCacheEntryExpiry(lat: number, lon: number): number | null {
  const e = contextCache.get(cacheKey(lat, lon));
  return e ? e.expiresAt : null;
}

function timeoutPromise<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

function isInIframe() {
  if (typeof window === "undefined") return false;
  try { return window.self !== window.top; } catch { return true; }
}

function getIframePermissionsReason(): string | null {
  if (typeof window === "undefined") return null;
  if (!isInIframe()) return null;
  try {
    const frame = window.frameElement as HTMLIFrameElement | null;
    if (frame) {
      const allow = frame.getAttribute("allow") || "";
      if (!/geolocation/i.test(allow)) {
        return "The parent page's <iframe> tag does not include `allow=\"geolocation\"`, so the browser blocks navigator.geolocation here.";
      }
    }
  } catch {}
  return "This page is running inside an <iframe>. Browsers (and Permissions-Policy) often block geolocation in framed contexts unless the parent page explicitly allows it.";
}

function buildGeoDebugInfo(extra: { locError?: string; iframeReason?: string | null }): string {
  const lines: string[] = [];
  const now = new Date().toISOString();
  lines.push(`# City Wallet — Geolocation debug (${now})`);
  if (typeof window !== "undefined") {
    lines.push(`URL: ${window.location.href}`);
  }
  if (typeof navigator !== "undefined") {
    lines.push(`UserAgent: ${navigator.userAgent}`);
    lines.push(`Language: ${navigator.language}`);
    lines.push(`Online: ${navigator.onLine}`);
    lines.push(`geolocation API present: ${!!navigator.geolocation}`);
  }
  let inIframe = false;
  try { inIframe = window.self !== window.top; } catch { inIframe = true; }
  lines.push(`In iframe: ${inIframe}`);
  try {
    const frame = (typeof window !== "undefined" ? window.frameElement : null) as HTMLIFrameElement | null;
    if (frame) {
      lines.push(`Frame allow attr: ${frame.getAttribute("allow") ?? "(none)"}`);
      lines.push(`Frame sandbox attr: ${frame.getAttribute("sandbox") ?? "(none)"}`);
    } else {
      lines.push(`Frame element: not accessible (cross-origin or not framed)`);
    }
  } catch (e) {
    lines.push(`Frame element: inaccessible (${e instanceof Error ? e.message : String(e)})`);
  }
  if (typeof document !== "undefined" && (document as any).featurePolicy?.allowsFeature) {
    try {
      lines.push(`featurePolicy.allowsFeature("geolocation"): ${(document as any).featurePolicy.allowsFeature("geolocation")}`);
    } catch {}
  }
  if (typeof navigator !== "undefined" && (navigator as any).permissions?.query) {
    // can't await synchronously; note it separately
    lines.push(`navigator.permissions: available (state queried separately)`);
  }
  if (extra.iframeReason) lines.push(`Detected reason: ${extra.iframeReason}`);
  if (extra.locError) lines.push(`Last error: ${extra.locError}`);
  return lines.join("\n");
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "success" }) {
  return (
    <div className="rounded-lg border border-border bg-background p-2">
      <p className="text-[9px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className={`mt-0.5 text-base font-semibold ${tone === "success" ? "text-success" : "text-foreground"}`}>
        {value}
      </p>
    </div>
  );
}

function Demo() {
  const [ctx, setCtx] = useState<CityContext>(STUTTGART_DEFAULT);
  const [rule] = useState<MerchantRule>(DEFAULT_MERCHANT_RULE);
  const [offer, setOffer] = useState<GeneratedOffer | null>(null);
  const [source, setSource] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string>("");
  const [liveBadge, setLiveBadge] = useState<string>("");
  const [embedded, setEmbedded] = useState(false);
  const [iframeReason, setIframeReason] = useState<string | null>(null);
  const [showBlockedPanel, setShowBlockedPanel] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchResults, setSearchResults] = useState<{ label: string; lat: number; lon: number }[]>([]);
  const [genError, setGenError] = useState<string>("");
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [retryMax, setRetryMax] = useState(1);
  const [backoffMs, setBackoffMs] = useState(0);
  const [backoffRemaining, setBackoffRemaining] = useState(0);
  const [contextCacheHit, setContextCacheHit] = useState(false);
  const [debugCopied, setDebugCopied] = useState(false);
  const [debugShared, setDebugShared] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [cacheTick, setCacheTick] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [currentCoords, setCurrentCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const lastPickRef = useRef<SavedCity | null>(null);

  useEffect(() => {
    setEmbedded(isInIframe());
    setIframeReason(getIframePermissionsReason());
  }, []);

  // Subscribe to cache stat changes
  useEffect(() => {
    const fn = () => setCacheTick((t) => t + 1);
    cacheListeners.add(fn);
    return () => { cacheListeners.delete(fn); };
  }, []);

  // Tick once a second so the TTL countdown updates live
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const cacheTtlSecondsLeft = useMemo(() => {
    if (!currentCoords) return null;
    const exp = getCacheEntryExpiry(currentCoords.lat, currentCoords.lon);
    if (!exp) return null;
    return Math.max(0, Math.ceil((exp - nowTick) / 1000));
    // cacheTick triggers re-eval after clear/refresh
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentCoords, nowTick, cacheTick]);

  const compositeState = useMemo(() => describeState(ctx), [ctx]);

  async function regenerate(next: CityContext = ctx, opts: { withRetry?: boolean } = {}) {
    setLoading(true);
    setStage("idle");
    setGenError("");
    const maxAttempts = opts.withRetry ? 4 : 1;
    setRetryMax(maxAttempts);
    let attempt = 0;
    let lastErr: unknown = null;
    while (attempt < maxAttempts) {
      attempt += 1;
      setRetryAttempt(attempt);
      setBackoffMs(0);
      setBackoffRemaining(0);
      try {
        const res = await timeoutPromise(
          generateOffer({ data: { context: next, rule } }),
          12000
        );
        setOffer(res.offer);
        setSource(res.source);
        setStage("notification");
        setGenError("");
        setLoading(false);
        setRetryAttempt(0);
        setRetryMax(1);
        return;
      } catch (e) {
        lastErr = e;
        if (attempt < maxAttempts) {
          const backoff = Math.min(8000, 600 * 2 ** (attempt - 1));
          setBackoffMs(backoff);
          setBackoffRemaining(backoff);
          const start = Date.now();
          while (Date.now() - start < backoff) {
            await sleep(100);
            setBackoffRemaining(Math.max(0, backoff - (Date.now() - start)));
          }
          setBackoffMs(0);
          setBackoffRemaining(0);
        }
      }
    }
    setLoading(false);
    setRetryAttempt(0);
    setRetryMax(1);
    setBackoffMs(0);
    setBackoffRemaining(0);
    const msg = lastErr instanceof Error ? lastErr.message : "Offer generation failed.";
    setGenError(msg);
  }

  function retryGeneration() {
    void regenerate(ctx, { withRetry: true });
  }

  async function useMyLocation() {
    setLocError("");
    setShowBlockedPanel(false);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocError("Geolocation is not available in this browser.");
      setShowBlockedPanel(true);
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const cached = await getLiveContextCached(latitude, longitude);
          const res = cached.value;
          setContextCacheHit(cached.fromCache);
          setCurrentCoords({ lat: latitude, lon: longitude });
          setCtx(res.context);
          setLiveBadge(`${res.resolvedCity}${res.locality ? " · " + res.locality : ""}`);
          const pick: SavedCity = { label: res.resolvedCity, lat: latitude, lon: longitude, source: "gps" };
          lastPickRef.current = pick;
          persistCity(pick);
          await regenerate(res.context);
        } catch (e: any) {
          setLocError(e?.message ?? "Failed to fetch live context.");
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        const code = err.code;
        let msg = err.message || "Location permission denied.";
        if (code === 1) {
          msg = embedded
            ? "Location blocked in this preview frame. Open the demo in a new tab — or pick a city below."
            : "Permission denied. Allow location in your browser address bar — or pick a city below.";
        } else if (code === 2) {
          msg = "Position unavailable right now. Try again or pick a city below.";
        } else if (code === 3) {
          msg = "Location lookup timed out. Try again or pick a city below.";
        }
        setLocError(msg);
        setShowBlockedPanel(true);
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60_000 }
    );
  }

  async function useCity(
    city: { label: string; lat: number; lon: number },
    opts: { source?: CitySource; query?: string; autoGenerate?: boolean } = {}
  ) {
    setLocError("");
    setLocating(true);
    try {
      const cached = await getLiveContextCached(city.lat, city.lon);
      const res = cached.value;
      setContextCacheHit(cached.fromCache);
      setCurrentCoords({ lat: city.lat, lon: city.lon });
      setCtx(res.context);
      setLiveBadge(`${res.resolvedCity}${res.locality ? " · " + res.locality : ""}`);
      const pick: SavedCity = {
        label: city.label,
        lat: city.lat,
        lon: city.lon,
        source: opts.source,
        query: opts.query,
      };
      lastPickRef.current = pick;
      persistCity(pick);
      // Persist search query/source separately so the search box prefills
      // correctly even when the selected city came from URL/quick/gps later.
      if (opts.source === "search" && opts.query && opts.query.trim()) {
        persistSearch({ query: opts.query, source: "search", savedAt: Date.now() });
      }
      // sync URL so the link is shareable
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("lat", String(city.lat));
        url.searchParams.set("lon", String(city.lon));
        url.searchParams.set("city", city.label);
        window.history.replaceState({}, "", url.toString());
      } catch {}
      if (opts.autoGenerate !== false) {
        await regenerate(res.context);
      }
    } catch (e: any) {
      setLocError(e?.message ?? "Failed to fetch live context.");
    } finally {
      setLocating(false);
    }
  }

  // Bootstrap: prefer ?lat=&lon= URL params, then localStorage saved city, else Stuttgart.
  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        if (typeof window !== "undefined") {
          // Always prefill the search box from its own saved key first.
          const savedSearch = loadSavedSearch();
          if (savedSearch?.query) {
            setSearchQ(savedSearch.query);
          }
          const params = new URLSearchParams(window.location.search);
          const lat = parseFloat(params.get("lat") ?? "");
          const lon = parseFloat(params.get("lon") ?? "");
          const cityParam = params.get("city");
          const label = cityParam || "Shared location";
          if (Number.isFinite(lat) && Number.isFinite(lon)) {
            if (cancelled) return;
            await useCity({ label, lat, lon }, { source: "url", query: cityParam ?? undefined });
            return;
          }
          // Allow ?city=Berlin without coords by resolving via Nominatim.
          if (cityParam && cityParam.trim()) {
            try {
              const r = await fetch(
                `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(cityParam)}&format=json&limit=1`,
                { headers: { "Accept": "application/json" } }
              );
              if (r.ok) {
                const j: any[] = await r.json();
                const first = j?.[0];
                if (first && Number.isFinite(parseFloat(first.lat)) && Number.isFinite(parseFloat(first.lon))) {
                  if (cancelled) return;
                  await useCity(
                    { label: cityParam, lat: parseFloat(first.lat), lon: parseFloat(first.lon) },
                    { source: "url", query: cityParam }
                  );
                  return;
                }
              }
            } catch {}
          }
          const saved = loadSavedCity();
          if (saved) {
            if (cancelled) return;
            // Fallback to the city record if no separate saved-search exists yet
            if (!savedSearch?.query && saved.source === "search") {
              setSearchQ(saved.query || saved.label);
            }
            await useCity(saved, { source: saved.source, query: saved.query });
            return;
          }
        }
        if (!cancelled) await regenerate(STUTTGART_DEFAULT);
      } catch {
        if (!cancelled) await regenerate(STUTTGART_DEFAULT);
      }
    }
    void boot();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function searchPlaces(q: string) {
    setSearchError("");
    if (!q.trim()) { setSearchResults([]); return; }
    setSearching(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&addressdetails=1`;
      const r = await fetch(url, { headers: { "Accept": "application/json" } });
      if (!r.ok) throw new Error(`Search failed (${r.status})`);
      const j: any[] = await r.json();
      setSearchResults(
        (j ?? []).map((item: any) => ({
          label: item.display_name as string,
          lat: parseFloat(item.lat),
          lon: parseFloat(item.lon),
        })).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon))
      );
    } catch (e: any) {
      setSearchError(e?.message ?? "Search failed");
    } finally {
      setSearching(false);
    }
  }

  async function shareDemoLink() {
    if (typeof window === "undefined") return;
    const pick = lastPickRef.current;
    const url = new URL(window.location.origin + "/demo");
    if (pick) {
      url.searchParams.set("lat", String(pick.lat));
      url.searchParams.set("lon", String(pick.lon));
      url.searchParams.set("city", pick.label);
    } else {
      // fall back to current ctx city if available
      const params = new URLSearchParams(window.location.search);
      if (params.get("lat") && params.get("lon")) {
        url.search = params.toString();
      }
    }
    const link = url.toString();
    try {
      if (navigator.share) {
        await navigator.share({ title: "City Wallet — Live demo", text: "See the same offer I just generated:", url: link });
        return;
      }
    } catch {}
    try {
      await navigator.clipboard.writeText(link);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", link);
    }
  }

  async function copyDebugInfo() {
    let perm = "";
    try {
      const p = await (navigator as any).permissions?.query?.({ name: "geolocation" as PermissionName });
      if (p?.state) perm = `\nPermissions API state: ${p.state}`;
    } catch {}
    const text = buildGeoDebugInfo({ locError, iframeReason }) + perm;
    try {
      await navigator.clipboard.writeText(text);
      setDebugCopied(true);
      setTimeout(() => setDebugCopied(false), 2000);
    } catch {
      window.prompt("Copy this debug info:", text);
    }
  }

  function buildDemoLink(): string {
    if (typeof window === "undefined") return "/demo";
    const url = new URL(window.location.origin + "/demo");
    const pick = lastPickRef.current;
    if (pick) {
      url.searchParams.set("lat", String(pick.lat));
      url.searchParams.set("lon", String(pick.lon));
      url.searchParams.set("city", pick.label);
    } else {
      const params = new URLSearchParams(window.location.search);
      if (params.get("lat") && params.get("lon")) url.search = params.toString();
    }
    return url.toString();
  }

  async function shareDebugInfo() {
    let perm = "";
    try {
      const p = await (navigator as any).permissions?.query?.({ name: "geolocation" as PermissionName });
      if (p?.state) perm = `\nPermissions API state: ${p.state}`;
    } catch {}
    const debug = buildGeoDebugInfo({ locError, iframeReason }) + perm;
    const link = buildDemoLink();
    const message =
      `Hi — I hit an issue on City Wallet /demo.\n\n` +
      `Reproduce here: ${link}\n\n` +
      `--- Debug info ---\n${debug}`;
    try {
      if (typeof navigator !== "undefined" && (navigator as any).share) {
        await (navigator as any).share({
          title: "City Wallet — debug report",
          text: message,
          url: link,
        });
        return;
      }
    } catch {}
    try {
      await navigator.clipboard.writeText(message);
      setDebugShared(true);
      setTimeout(() => setDebugShared(false), 2000);
    } catch {
      window.prompt("Copy this debug report:", message);
    }
  }

  function handleClearCache() {
    clearContextCache();
    setContextCacheHit(false);
    setCacheCleared(true);
    setTimeout(() => setCacheCleared(false), 1500);
  }

  function update<K extends keyof CityContext>(k: K, v: CityContext[K]) {
    const next = { ...ctx, [k]: v };
    setCtx(next);
  }

  function updateMerchant<K extends keyof CityContext["nearbyMerchant"]>(k: K, v: CityContext["nearbyMerchant"][K]) {
    const next = { ...ctx, nearbyMerchant: { ...ctx.nearbyMerchant, [k]: v } };
    setCtx(next);
  }

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex flex-col gap-2">
          <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Module 01 + 02 + 03</p>
          <h1 className="font-display text-4xl font-semibold tracking-tight text-balance">Zeeshan's lunch break, in real time.</h1>
          <p className="max-w-2xl text-muted-foreground">Adjust the context on the left. The AI rewrites the offer for the new moment, and you can walk it through redemption on the right.</p>
        </div>

        <div className="mt-10 grid gap-8 lg:grid-cols-[400px_1fr]">
          {/* CONTEXT PANEL */}
          <aside className="space-y-4">
            <Panel title="Context Sensing Layer" subtitle="Live signals">
              <div className="mb-3">
                <button
                  onClick={useMyLocation}
                  disabled={locating || loading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-brand/40 bg-brand-soft/40 px-3 py-2 text-sm font-semibold text-brand transition hover:bg-brand-soft/60 disabled:opacity-60"
                >
                  <span>📍</span>
                  {locating ? "Locating & generating…" : "Use my live location"}
                </button>
                {liveBadge && (
                  <p className="mt-1.5 text-[10px] uppercase tracking-widest text-success">Live · {liveBadge}</p>
                )}
                {locError && (
                  <p className="mt-1.5 text-[10px] text-destructive" role="alert">{locError}</p>
                )}
                {embedded && !liveBadge && (
                  <p className="mt-1.5 text-[10px] text-muted-foreground">
                    Tip: browser geolocation is blocked inside the editor preview.{" "}
                    <a
                      href={typeof window !== "undefined" ? window.location.href : "/demo"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline text-brand"
                    >
                      Open in a new tab
                    </a>{" "}
                    or pick a city below.
                  </p>
                )}
                <div className="mt-2">
                  <p className="text-[10px] uppercase tracking-widest text-muted-foreground">Quick cities</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {QUICK_CITIES.map((c) => (
                      <button
                        key={c.label}
                        onClick={() => useCity(c, { source: "quick" })}
                        disabled={locating || loading}
                        className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground transition hover:bg-secondary disabled:opacity-60"
                      >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-3">
                  <label htmlFor="city-search" className="text-[10px] uppercase tracking-widest text-muted-foreground">
                    Search any city or address
                  </label>
                  <form
                    onSubmit={(e) => { e.preventDefault(); void searchPlaces(searchQ); }}
                    className="mt-1.5 flex gap-1.5"
                  >
                    <input
                      id="city-search"
                      type="text"
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                      placeholder="e.g. Paris, or 10 Downing Street"
                      className="flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-brand"
                      disabled={searching || locating || loading}
                    />
                    <button
                      type="submit"
                      disabled={searching || locating || loading || !searchQ.trim()}
                      className="rounded-md border border-brand/40 bg-brand-soft/40 px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-brand-soft/60 disabled:opacity-60"
                    >
                      {searching ? "…" : "Search"}
                    </button>
                  </form>
                  {searchError && (
                    <p className="mt-1 text-[10px] text-destructive" role="alert">{searchError}</p>
                  )}
                  {searchResults.length > 0 && (
                    <ul className="mt-1.5 max-h-40 overflow-auto rounded-md border border-border bg-background">
                      {searchResults.map((r, i) => (
                        <li key={i}>
                          <button
                            onClick={() => {
                              setSearchResults([]);
                              const shortLabel = r.label.split(",")[0] ?? r.label;
                              setSearchQ(shortLabel);
                              void useCity(
                                { label: shortLabel, lat: r.lat, lon: r.lon },
                                { source: "search", query: searchQ || shortLabel }
                              );
                            }}
                            className="block w-full truncate px-2.5 py-1.5 text-left text-xs hover:bg-secondary"
                            title={r.label}
                          >
                            {r.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {(showBlockedPanel || (embedded && locError)) && (
                  <div className="mt-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-destructive">Geolocation blocked</p>
                    <p className="mt-1 text-xs text-foreground">{locError || "The browser refused the geolocation request."}</p>
                    {iframeReason && (
                      <p className="mt-2 text-[11px] text-muted-foreground"><strong>Why:</strong> {iframeReason}</p>
                    )}
                    <ul className="mt-2 list-disc pl-4 text-[11px] text-muted-foreground space-y-1">
                      <li>Open the demo in a new tab — geolocation works on the standalone URL.</li>
                      <li>Click the lock/location icon in your browser's address bar and allow this site.</li>
                      <li>On iOS Safari: Settings → Safari → Location → Ask / Allow.</li>
                      <li>Or skip GPS and use the city search / quick-cities buttons above.</li>
                    </ul>
                    <div className="mt-2 flex gap-2">
                      <a
                        href={typeof window !== "undefined" ? window.location.href : "/demo"}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md border border-brand/40 bg-brand-soft/40 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft/60"
                      >
                        Open in new tab
                      </a>
                      <button
                        onClick={copyDebugInfo}
                        className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary"
                        title="Copy browser & iframe permission details to share when reporting an issue"
                      >
                        {debugCopied ? "Copied ✓" : "Copy debug info"}
                      </button>
                      <button
                        onClick={shareDebugInfo}
                        className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary"
                        title="Share a prefilled message with the debug info and a /demo URL for the current city"
                      >
                        {debugShared ? "Shared ✓" : "Share debug info"}
                      </button>
                      <button
                        onClick={() => setShowBlockedPanel(false)}
                        className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-secondary"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <SignalChip icon="🌡" label="Temperature" value={`${ctx.tempC}°C`} />
                <SignalChip icon="☁" label="Condition" value={ctx.condition} />
                <SignalChip icon="🕒" label="When" value={`${ctx.weekday} ${String(ctx.hour).padStart(2,"0")}:00`} />
                <SignalChip icon="📍" label="Distance" value={`${ctx.nearbyMerchant.distanceM}m`} />
                <SignalChip icon="👣" label="Intent" value={ctx.userIntent} />
                <SignalChip icon="💳" label="Payone density" value={`${Math.round(ctx.nearbyMerchant.transactionDensity*100)}%`} />
              </div>

              <div className="mt-4 rounded-lg border border-dashed border-brand/40 bg-brand-soft/30 p-3">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-brand">Composite state</p>
                <p className="mt-1 text-sm text-foreground">{compositeState}</p>
              </div>
            </Panel>

            <Panel title="Adjust the moment" subtitle="Watch the offer regenerate">
              <Slider label="Temperature (°C)" min={-5} max={35} value={ctx.tempC} onChange={(v) => update("tempC", v)} />
              <Slider label="Hour of day" min={6} max={22} value={ctx.hour} onChange={(v) => update("hour", v)} />
              <Slider
                label="Transaction density (%)"
                min={5}
                max={100}
                value={Math.round(ctx.nearbyMerchant.transactionDensity * 100)}
                onChange={(v) => updateMerchant("transactionDensity", v / 100)}
                hint="Lower = quieter merchant = stronger trigger"
              />
              <Select
                label="Weather"
                value={ctx.condition}
                onChange={(v) => update("condition", v as CityContext["condition"])}
                options={["cold","rain","sunny","warm","snow"]}
              />
              <Select
                label="User intent (on-device)"
                value={ctx.userIntent}
                onChange={(v) => update("userIntent", v as CityContext["userIntent"])}
                options={["browsing","commuting","stationary"]}
              />
              <button
                onClick={() => regenerate()}
                disabled={loading}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-brand px-4 py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated transition hover:opacity-95 disabled:opacity-60"
              >
                {loading ? "Generating…" : "Regenerate offer"}
              </button>
              {source && <p className="mt-2 text-[10px] uppercase tracking-widest text-muted-foreground">source: {source}</p>}
            </Panel>

            <Panel title="Live context cache" subtitle={`TTL ${Math.round(CONTEXT_TTL_MS / 1000)}s · per city`}>
              <div className="grid grid-cols-3 gap-2 text-center">
                <Stat label="Hits" value={String(cacheStats.hits)} tone="success" />
                <Stat label="Misses" value={String(cacheStats.misses)} />
                <Stat
                  label="Entries"
                  value={String(contextCache.size)}
                />
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Last fetch:{" "}
                {cacheStats.lastFetchAt
                  ? `${Math.max(0, Math.round((nowTick - cacheStats.lastFetchAt) / 1000))}s ago`
                  : "—"}
                {cacheStats.lastFetchKey ? ` · ${cacheStats.lastFetchKey}` : ""}
              </p>
              {cacheTtlSecondsLeft !== null && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Current city expires in{" "}
                  <span className="font-medium text-foreground">
                    {cacheTtlSecondsLeft}s
                  </span>
                </p>
              )}
              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={handleClearCache}
                  className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary"
                  title="Clear all cached live-context entries"
                >
                  {cacheCleared ? "Cleared ✓" : "Clear cache"}
                </button>
                <span className="text-[10px] text-muted-foreground">
                  Forces fresh weather + merchant data on next pick
                </span>
              </div>
              {/* hidden tick references so React re-renders on cache changes */}
              <span className="sr-only">{cacheTick}</span>
            </Panel>
          </aside>

          {/* PHONE + FLOW */}
          <section className="grid gap-8 lg:grid-cols-[320px_1fr]">
            <div className="flex justify-center lg:justify-start">
              <PhoneFrame>
                <div className="absolute inset-0 flex flex-col bg-gradient-to-b from-[oklch(0.18_0.04_265)] to-[oklch(0.14_0.04_265)] p-4 text-white">
                  <div className="flex items-center justify-between text-[10px] opacity-80">
                    <span>{String(ctx.hour).padStart(2,"0")}:47</span>
                    <span>5G · 84%</span>
                  </div>

                  {!offer && <div className="mt-24 text-center text-xs opacity-60">Loading context…</div>}

                  {offer && stage === "notification" && (
                    <NotificationView offer={offer} ctx={ctx} onTap={() => setStage("card")} />
                  )}
                  {offer && stage === "card" && (
                    <OfferCardView offer={offer} ctx={ctx} onAccept={() => setStage("checkout")} onDismiss={() => setStage("idle")} />
                  )}
                  {offer && stage === "checkout" && (
                    <CheckoutView offer={offer} onScanned={() => setStage("scanned")} />
                  )}
                  {offer && stage === "scanned" && (
                    <ScannedView offer={offer} onDone={() => setStage("done")} />
                  )}
                  {offer && stage === "done" && (
                    <DoneView offer={offer} onAgain={() => setStage("notification")} />
                  )}
                </div>
              </PhoneFrame>
            </div>

            <div className="space-y-4">
              <Panel title="Generative Offer Engine" subtitle={offer ? `Generated • ${source}` : "Awaiting context"}>
                {genError && (
                  <div className="mb-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-destructive">Generation failed</p>
                    <p className="mt-1 text-xs">{genError}</p>
                    <button
                      onClick={retryGeneration}
                      disabled={loading}
                      className="mt-2 rounded-md border border-brand/40 bg-brand-soft/40 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft/60 disabled:opacity-60"
                    >
                      {loading ? `Retrying… (attempt ${retryAttempt})` : "Retry with backoff"}
                    </button>
                  </div>
                )}
                {loading && (
                  <div className="mb-3 rounded-lg border border-border bg-secondary/40 p-3" role="status" aria-live="polite">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                        Generating offer
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Attempt {Math.max(1, retryAttempt)}{retryMax > 1 ? ` of ${retryMax}` : ""}
                      </p>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-background">
                      <div
                        className={`h-full ${backoffMs > 0 ? "bg-brand/60" : "bg-brand animate-pulse"}`}
                        style={{
                          width:
                            backoffMs > 0
                              ? `${Math.max(0, 100 - (backoffRemaining / backoffMs) * 100)}%`
                              : "100%",
                          transition: "width 120ms linear",
                        }}
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-muted-foreground">
                      {backoffMs > 0
                        ? `Backing off ~${(backoffRemaining / 1000).toFixed(1)}s before retry…`
                        : retryAttempt > 1
                        ? "Retrying request to the offer engine…"
                        : "Calling the offer engine (12s timeout)…"}
                    </p>
                  </div>
                )}
                {!loading && (contextCacheHit || cacheTtlSecondsLeft !== null) && (
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {contextCacheHit && (
                      <span className="text-[10px] uppercase tracking-widest text-success">
                        Live context · cached (fast)
                      </span>
                    )}
                    {cacheTtlSecondsLeft !== null && cacheTtlSecondsLeft > 0 && (
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        TTL {cacheTtlSecondsLeft}s
                      </span>
                    )}
                    {cacheTtlSecondsLeft === 0 && (
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        TTL expired
                      </span>
                    )}
                    <button
                      onClick={handleClearCache}
                      className="rounded-md border border-border bg-background px-2 py-0.5 text-[10px] font-medium text-foreground hover:bg-secondary"
                      title="Clear the per-city live context cache to force fresh weather + merchant data"
                    >
                      {cacheCleared ? "Cleared ✓" : "Clear cache"}
                    </button>
                  </div>
                )}
                {offer ? (
                  <div className="space-y-3">
                    <div className="rounded-lg border border-border bg-card p-4">
                      <div className="flex items-start justify-between">
                        <div className="font-display text-lg font-semibold leading-snug text-balance">{offer.headline}</div>
                        <span className="rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">−{offer.discountPct}%</span>
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">{offer.body}</p>
                      <div className="mt-3 flex items-center gap-3 text-xs">
                        <Tag>{offer.itemName}</Tag>
                        <Tag>{offer.tone}</Tag>
                        <Tag>{offer.validForMinutes} min</Tag>
                        <Tag>€{offer.priceBefore.toFixed(2)} → €{offer.priceAfter.toFixed(2)}</Tag>
                      </div>
                      <div className="mt-3 flex items-center gap-2">
                        <button
                          onClick={shareDemoLink}
                          className="rounded-md border border-brand/40 bg-brand-soft/40 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft/60"
                        >
                          {shareCopied ? "Link copied ✓" : "Share this demo link"}
                        </button>
                        <span className="text-[10px] text-muted-foreground">URL includes the city coordinates</span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-dashed border-border bg-secondary/40 p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Why this offer, why now</p>
                      <p className="mt-1 text-sm">{offer.reason}</p>
                    </div>
                  </div>
                ) : <div className="h-32 rounded-lg shimmer" />}
              </Panel>

              <Panel title="Flow status" subtitle="End-to-end loop">
                <ol className="space-y-2 text-sm">
                  <FlowStep done={stage !== "idle"} active={stage === "notification"}>Push notification on lock screen</FlowStep>
                  <FlowStep done={["card","checkout","scanned","done"].includes(stage)} active={stage === "card"}>Tap → GenUI offer card</FlowStep>
                  <FlowStep done={["checkout","scanned","done"].includes(stage)} active={stage === "checkout"}>Accept → dynamic QR / token</FlowStep>
                  <FlowStep done={["scanned","done"].includes(stage)} active={stage === "scanned"}>Merchant scans → POS validated</FlowStep>
                  <FlowStep done={stage === "done"} active={stage === "done"}>Cashback credited via Payone</FlowStep>
                </ol>
              </Panel>

              <Panel title="UX requirements — addressed" subtitle="Where the challenge is won">
                <div className="grid gap-3 sm:grid-cols-2 text-sm">
                  <UxItem q="Where?" a="Lock-screen push → in-app card. Highest attention, lowest friction." />
                  <UxItem q="How does it speak?" a="Tone is generated to match the moment (warm / playful / factual)." />
                  <UxItem q="First 3 seconds?" a="One emoji, one headline ≤ 7 words, one big discount chip. No scroll." />
                  <UxItem q="How does it end?" a="Expiry timer, accept → success state, dismiss → quiet (no nag)." />
                </div>
              </Panel>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function describeState(c: CityContext) {
  const weather = c.condition === "cold" || c.condition === "rain" || c.condition === "snow" ? `${c.condition} ${c.tempC}°C` : `${c.condition} ${c.tempC}°C`;
  const demand = c.nearbyMerchant.transactionDensity < 0.3 ? "unusually low transaction volume" : c.nearbyMerchant.transactionDensity > 0.7 ? "busy merchant" : "normal demand";
  return `${weather} + ${c.weekday} ${String(c.hour).padStart(2,"0")}:00 + ${demand} at ${c.nearbyMerchant.name} (${c.nearbyMerchant.distanceM}m, user ${c.userIntent})`;
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h3 className="font-display text-sm font-semibold">{title}</h3>
        {subtitle && <span className="text-[10px] uppercase tracking-widest text-muted-foreground">{subtitle}</span>}
      </div>
      {children}
    </div>
  );
}

function SignalChip({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
      <span className="text-base">{icon}</span>
      <div className="min-w-0">
        <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
        <p className="truncate text-sm font-medium">{value}</p>
      </div>
    </div>
  );
}

function Slider({ label, min, max, value, onChange, hint }: { label: string; min: number; max: number; value: number; onChange: (v: number) => void; hint?: string }) {
  return (
    <div className="mt-3">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{value}</span>
      </div>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(+e.target.value)} className="mt-1.5 w-full accent-[oklch(0.55_0.22_262)]" />
      {hint && <p className="text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <div className="mt-3">
      <div className="flex justify-between text-xs"><span className="text-muted-foreground">{label}</span></div>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1.5 w-full rounded-md border border-border bg-background px-3 py-2 text-sm">
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

function Tag({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-xs">{children}</span>;
}

function FlowStep({ done, active, children }: { done: boolean; active?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3">
      <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${done ? "bg-success text-white" : active ? "bg-brand text-white animate-pulse-ring" : "bg-secondary text-muted-foreground"}`}>
        {done ? "✓" : "•"}
      </span>
      <span className={done || active ? "text-foreground" : "text-muted-foreground"}>{children}</span>
    </li>
  );
}

function UxItem({ q, a }: { q: string; a: string }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <p className="text-[10px] font-semibold uppercase tracking-widest text-brand">{q}</p>
      <p className="mt-1 text-sm">{a}</p>
    </div>
  );
}

/* === Phone screens === */

function NotificationView({ offer, ctx, onTap }: { offer: GeneratedOffer; ctx: CityContext; onTap: () => void }) {
  return (
    <div className="mt-12 space-y-3">
      <p className="text-center text-[10px] uppercase tracking-widest opacity-50">Tuesday, {String(ctx.hour).padStart(2,"0")}:47</p>
      <button onClick={onTap} className="w-full rounded-2xl bg-white/10 p-4 text-left backdrop-blur-md ring-1 ring-white/20 animate-float-up">
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest opacity-70">
          <span className="h-1.5 w-1.5 rounded-full bg-[oklch(0.7_0.17_158)]" /> City Wallet · now
        </div>
        <div className="mt-2 flex items-start gap-3">
          <div className="text-2xl">{offer.emoji}</div>
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold leading-tight">{offer.headline}</p>
            <p className="mt-1 text-[11px] opacity-70">{ctx.nearbyMerchant.name} · {ctx.nearbyMerchant.distanceM}m · −{offer.discountPct}%</p>
          </div>
        </div>
      </button>
      <p className="text-center text-[10px] opacity-50">Tap to open</p>
    </div>
  );
}

function OfferCardView({ offer, ctx, onAccept, onDismiss }: { offer: GeneratedOffer; ctx: CityContext; onAccept: () => void; onDismiss: () => void }) {
  return (
    <div className="mt-6 flex h-full flex-col animate-float-up">
      <div className="flex items-center justify-between text-[10px] opacity-60">
        <button onClick={onDismiss}>← Dismiss</button>
        <span>Valid {offer.validForMinutes} min</span>
      </div>
      <div className="mt-4 rounded-2xl bg-white/10 p-4 ring-1 ring-white/20">
        <div className="flex items-start justify-between">
          <div className="text-4xl">{offer.emoji}</div>
          <span className="rounded-full bg-[oklch(0.7_0.17_158)]/30 px-2.5 py-1 text-[11px] font-semibold text-[oklch(0.85_0.17_158)]">−{offer.discountPct}%</span>
        </div>
        <p className="mt-3 font-display text-xl font-semibold leading-tight">{offer.headline}</p>
        <p className="mt-2 text-xs opacity-80">{offer.body}</p>

        <div className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
          <Mini k="Where" v={`${ctx.nearbyMerchant.name} · ${ctx.nearbyMerchant.distanceM}m`} />
          <Mini k="Item" v={offer.itemName} />
          <Mini k="Was" v={`€${offer.priceBefore.toFixed(2)}`} />
          <Mini k="Now" v={`€${offer.priceAfter.toFixed(2)}`} highlight />
        </div>

        <p className="mt-3 text-[10px] opacity-60">{offer.reason}</p>
      </div>

      <button onClick={onAccept} className="mt-auto w-full rounded-xl bg-white py-3 text-sm font-semibold text-[oklch(0.18_0.04_265)] shadow-elevated">
        {offer.cta}
      </button>
      <button onClick={onDismiss} className="mt-2 w-full py-2 text-[11px] opacity-60">Not now</button>
    </div>
  );
}

function Mini({ k, v, highlight }: { k: string; v: string; highlight?: boolean }) {
  return (
    <div className={`rounded-md p-2 ${highlight ? "bg-[oklch(0.7_0.17_158)]/20" : "bg-white/5"}`}>
      <p className="text-[9px] uppercase tracking-widest opacity-60">{k}</p>
      <p className="font-medium">{v}</p>
    </div>
  );
}

function CheckoutView({ offer, onScanned }: { offer: GeneratedOffer; onScanned: () => void }) {
  // Generate a deterministic-ish token
  const token = useMemo(() => `CW-${Math.random().toString(36).slice(2, 8).toUpperCase()}`, []);
  return (
    <div className="mt-6 flex h-full flex-col items-center text-center animate-float-up">
      <p className="text-[10px] uppercase tracking-widest opacity-60">Show at counter</p>
      <p className="mt-2 font-display text-lg font-semibold">{offer.itemName} · −{offer.discountPct}%</p>

      <div className="mt-5 rounded-2xl bg-white p-4 shadow-elevated">
        <QrSquare seed={token} />
        <p className="mt-2 font-mono text-xs text-[oklch(0.18_0.04_265)]">{token}</p>
      </div>

      <p className="mt-4 text-[11px] opacity-70">Token signed locally · 1 use · valid {offer.validForMinutes} min</p>
      <button onClick={onScanned} className="mt-auto w-full rounded-xl bg-white py-3 text-sm font-semibold text-[oklch(0.18_0.04_265)]">
        Simulate merchant scan
      </button>
    </div>
  );
}

function ScannedView({ offer, onDone }: { offer: GeneratedOffer; onDone: () => void }) {
  useEffect(() => { const t = setTimeout(onDone, 1400); return () => clearTimeout(t); }, [onDone]);
  return (
    <div className="mt-24 flex flex-col items-center text-center animate-float-up">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[oklch(0.7_0.17_158)] text-2xl text-white animate-pulse-ring">✓</div>
      <p className="mt-4 font-display text-lg font-semibold">Validated at POS</p>
      <p className="mt-1 text-xs opacity-70">{offer.itemName} · €{offer.priceAfter.toFixed(2)}</p>
    </div>
  );
}

function DoneView({ offer, onAgain }: { offer: GeneratedOffer; onAgain: () => void }) {
  const cashback = +(offer.priceBefore - offer.priceAfter).toFixed(2);
  return (
    <div className="mt-12 flex h-full flex-col text-center animate-float-up">
      <p className="text-[10px] uppercase tracking-widest opacity-60">All done</p>
      <p className="mt-2 font-display text-2xl font-semibold leading-tight">Enjoy, Zeeshan ☕</p>

      <div className="mt-5 rounded-2xl bg-white/10 p-4 ring-1 ring-white/20">
        <p className="text-[10px] uppercase tracking-widest opacity-60">Cashback via Payone</p>
        <p className="mt-1 font-display text-3xl font-semibold">+€{cashback.toFixed(2)}</p>
        <p className="mt-1 text-[11px] opacity-70">Credited to your Sparkasse account in seconds</p>
      </div>

      <p className="mt-5 text-[11px] opacity-60">Movement data stayed on this device. Only an abstract intent signal reached the server.</p>
      <button onClick={onAgain} className="mt-auto w-full rounded-xl bg-white/10 py-3 text-sm font-semibold ring-1 ring-white/20">Run the loop again</button>
    </div>
  );
}

function QrSquare({ seed }: { seed: string }) {
  // Deterministic 9x9 dot grid based on seed
  const cells = useMemo(() => {
    const arr: boolean[] = [];
    let h = 0;
    for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
    for (let i = 0; i < 81; i++) {
      h = (h * 1103515245 + 12345) | 0;
      arr.push(((h >> 16) & 1) === 1);
    }
    // force corner anchors
    [0,1,2,9,10,11,18,19,20, 6,7,8,15,16,17,24,25,26, 54,55,56,63,64,65,72,73,74].forEach(i => arr[i] = true);
    return arr;
  }, [seed]);
  return (
    <div className="grid h-36 w-36 grid-cols-9 gap-[2px]">
      {cells.map((on, i) => (
        <div key={i} className={on ? "bg-[oklch(0.18_0.04_265)]" : "bg-transparent"} />
      ))}
    </div>
  );
}