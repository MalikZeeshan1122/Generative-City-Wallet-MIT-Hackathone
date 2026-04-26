import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import jsPDF from "jspdf";
import { toast } from "sonner";
import {
  STUTTGART_DEFAULT,
  type CityContext,
  type GeneratedOffer,
  type MerchantRule,
  type NearbyMerchant,
} from "@/lib/context-types";
import { generateOffer } from "@/server/generate-offer";
import { fetchLiveContext } from "../server/live-context";
import { logEvent } from "@/server/log-event";
import { MerchantStatsPanel } from "@/components/MerchantStatsPanel";
import { z } from "zod";

/* ===== Input validation schemas (defence in depth — also runs server-side via the offer fn) ===== */
const merchantRuleSchema = z.object({
  goal: z.string().trim().min(1, "Goal is required").max(120),
  maxDiscountPct: z
    .number({ invalid_type_error: "Max discount must be a number" })
    .int("Max discount must be a whole number")
    .min(5, "Discount must be at least 5%")
    .max(40, "Discount cannot exceed 40%"),
  itemHint: z.string().trim().max(120, "Item hint must be 120 characters or fewer").optional().or(z.literal("")),
  toneHint: z.enum(["warm", "playful", "factual"]),
});

const placeSchema = z.object({
  city: z.string().trim().min(1, "City is required").max(80, "City must be 80 characters or fewer"),
  locality: z.string().trim().max(80, "Neighborhood must be 80 characters or fewer").optional().or(z.literal("")),
});

function fireAndForgetLog(
  level: "info" | "warn" | "error",
  source: string,
  message: string,
  details?: Record<string, unknown>
) {
  // Don't await — never block UI on telemetry. Swallow all errors.
  try {
    void logEvent({
      data: {
        source,
        level,
        message,
        details,
        route: typeof window !== "undefined" ? window.location.pathname : undefined,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
      },
    }).catch(() => {});
  } catch { /* noop */ }
}

type SearchParams = {
  city?: string;
  locality?: string;
  privacy?: string;
  // surfaced for validation banner
  __invalid?: { reason: string; raw: Record<string, unknown> };
};

export const Route = createFileRoute("/merchant")({
  validateSearch: (search: Record<string, unknown>): SearchParams => {
    const cityRaw = search.city;
    const localityRaw = search.locality;
    const privacyRaw = search.privacy;
    const hasShareIntent = "city" in search || "locality" in search || "privacy" in search;

    let invalidReason = "";

    const city = typeof cityRaw === "string" && cityRaw.trim() ? cityRaw.trim() : undefined;
    const locality = typeof localityRaw === "string" && localityRaw.trim() ? localityRaw.trim() : undefined;

    let privacy: string | undefined;
    if (privacyRaw === undefined) {
      privacy = undefined;
    } else if (privacyRaw === "1" || privacyRaw === "0") {
      privacy = privacyRaw;
    } else {
      invalidReason = `The "privacy" flag must be 1 or 0 — got "${String(privacyRaw)}".`;
    }

    if (!invalidReason && hasShareIntent && !city && !locality) {
      invalidReason = "The share link is missing both city and locality.";
    }

    return {
      city,
      locality,
      privacy,
      __invalid: invalidReason
        ? { reason: invalidReason, raw: { city: cityRaw, locality: localityRaw, privacy: privacyRaw } }
        : undefined,
    };
  },
  head: () => ({
    meta: [
      { title: "Merchant view — City Wallet" },
      { name: "description", content: "Set goals and guardrails. The AI writes the offers. See accept rates, redemption and cashback paid in aggregate." },
      { property: "og:title", content: "City Wallet — Merchant view" },
      { property: "og:description", content: "Local merchants get the algorithm Amazon has — without the analyst team." },
    ],
  }),
  component: Merchant,
});

type LocStatus = "idle" | "explaining" | "requesting" | "fetching" | "ready" | "denied" | "unavailable" | "error";
type MerchantsStatus = "idle" | "loading" | "ready" | "empty" | "failed" | "synthetic";
type LogLevel = "info" | "ok" | "warn" | "error";
type LogEntry = { id: number; ts: number; level: LogLevel; msg: string };

/* ===== Offer history + error tracking types ===== */
type OfferHistoryEntry = {
  id: number;
  ts: number;
  offer: GeneratedOffer;
  source: string;
  merchantName: string;
  merchantCategory: string;
  city: string;
  rule: MerchantRule;
};

type FailureSource = "validation" | "offer-generation" | "live-context" | "merchants" | "geolocation";
type Failure = {
  id: number;
  ts: number;
  source: FailureSource;
  message: string;
  retry?: () => void;
};

const RADIUS_PRESETS = [100, 300, 800, 1500] as const;

const SYNTHETIC_NAMES = [
  "Café Mitte", "Bäckerei Sonne", "Trattoria Luigi", "Burger Werk",
  "Eis Paradiso", "Bistro Nord", "Kaffeehaus Adler", "Dim Sum Eck",
];
const SYNTHETIC_CATEGORIES = ["café", "bakery", "restaurant", "quick bite", "ice cream", "bistro", "café", "restaurant"];

function makeSyntheticMerchants(seedCity: string, radius: number): NearbyMerchant[] {
  // Deterministic from city name length so it's stable per city
  const seed = (seedCity || "x").length;
  return SYNTHETIC_NAMES.slice(0, 6).map((name, i) => {
    const dist = Math.min(radius, 60 + ((i * 73 + seed * 31) % radius));
    return {
      id: `syn-${i}`,
      name,
      category: SYNTHETIC_CATEGORIES[i] ?? "café",
      distanceM: dist,
      transactionDensity: 0.15 + ((i * 17 + seed) % 70) / 100,
    };
  }).sort((a, b) => a.distanceM - b.distanceM);
}

/* ===== Walking helpers (avg pace ~5 km/h = ~83 m/min) ===== */
const WALK_M_PER_MIN = 83;
function formatDistance(m: number): string {
  if (m < 1000) return `${m}m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`;
}
function formatWalkTime(m: number): string {
  const mins = m / WALK_M_PER_MIN;
  if (mins < 1) return "<1 min walk";
  if (mins < 60) return `~${Math.round(mins)} min walk`;
  const h = Math.floor(mins / 60);
  const rem = Math.round(mins % 60);
  return `~${h}h ${rem}m walk`;
}

/* ===== localStorage persistence ===== */
const PREFS_KEY = "city-wallet:merchant-prefs:v1";
const ANALYTICS_KEY = "city-wallet:merchant-analytics:v1";
const PDF_PREFS_KEY = "city-wallet:merchant-pdf-prefs:v1";

type StoredPrefs = {
  radius?: number;
  privacyMode?: boolean;
  lastMerchant?: { id: string; name: string; category: string; distanceM: number; transactionDensity: number } | null;
};

function loadPrefs(): StoredPrefs {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as StoredPrefs) : {};
  } catch {
    return {};
  }
}
function savePrefs(p: StoredPrefs) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* quota / private mode */ }
}

/* ===== Action analytics ===== */
type MerchantStat = { name: string; category: string; regenerated: number; accepted: number; dismissed: number };
type Analytics = Record<string, MerchantStat>;

function loadAnalytics(): Analytics {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ANALYTICS_KEY);
    return raw ? (JSON.parse(raw) as Analytics) : {};
  } catch {
    return {};
  }
}
function saveAnalytics(a: Analytics) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(ANALYTICS_KEY, JSON.stringify(a)); } catch { /* ignore */ }
}

/* ===== PDF export prefs ===== */
type PdfPrefs = {
  includeRules: boolean;
  includeContext: boolean;
  includeActions: boolean;
  includeWhyNow: boolean;
};
const DEFAULT_PDF_PREFS: PdfPrefs = {
  includeRules: true,
  includeContext: true,
  includeActions: true,
  includeWhyNow: true,
};
function loadPdfPrefs(): PdfPrefs {
  if (typeof window === "undefined") return DEFAULT_PDF_PREFS;
  try {
    const raw = window.localStorage.getItem(PDF_PREFS_KEY);
    if (!raw) return DEFAULT_PDF_PREFS;
    const p = JSON.parse(raw) as Partial<PdfPrefs>;
    return { ...DEFAULT_PDF_PREFS, ...p };
  } catch {
    return DEFAULT_PDF_PREFS;
  }
}
function savePdfPrefs(p: PdfPrefs) {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(PDF_PREFS_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

function Merchant() {
  const search = useSearch({ from: "/merchant" });
  // Read persisted prefs once before initialising state
  const persistedPrefs = useMemo(loadPrefs, []);
  const persistedAnalytics = useMemo(loadAnalytics, []);

  const [goal, setGoal] = useState("Fill quiet lunch hour");
  const [maxDiscount, setMaxDiscount] = useState(20);
  const [item, setItem] = useState("Warm drinks & pastries");
  const [tone, setTone] = useState<"warm" | "playful" | "factual">("warm");
  const [active, setActive] = useState(true);

  // Live location + privacy state
  const [locStatus, setLocStatus] = useState<LocStatus>("idle");
  const [locError, setLocError] = useState<string>("");
  // URL takes precedence over persisted prefs for privacy, then prefs, then default (true)
  const [privacyMode, setPrivacyMode] = useState<boolean>(
    search.privacy !== undefined ? search.privacy !== "0" : (persistedPrefs.privacyMode ?? true)
  );
  const [radius, setRadius] = useState<number>(persistedPrefs.radius ?? 400);

  // Share-link validation banner
  const [shareLinkError, setShareLinkError] = useState<string>(search.__invalid?.reason ?? "");

  // Hydrate from share-context URL (city/locality only — never coordinates)
  const initialCtx = useMemo<CityContext>(() => {
    if (search.city) {
      return { ...STUTTGART_DEFAULT, city: search.city, locality: search.locality };
    }
    return STUTTGART_DEFAULT;
  }, [search.city, search.locality]);

  const [ctx, setCtx] = useState<CityContext>(initialCtx);
  const [merchants, setMerchants] = useState<NearbyMerchant[]>([]);
  const [merchantsStatus, setMerchantsStatus] = useState<MerchantsStatus>("idle");
  const [merchantsError, setMerchantsError] = useState<string>("");
  const [merchantQuery, setMerchantQuery] = useState("");
  const [selectedMerchantId, setSelectedMerchantId] = useState<string | null>(persistedPrefs.lastMerchant?.id ?? null);
  const [editingPlace, setEditingPlace] = useState(false);
  const [cityDraft, setCityDraft] = useState(initialCtx.city);
  const [localityDraft, setLocalityDraft] = useState(initialCtx.locality ?? "");
  const [offer, setOffer] = useState<GeneratedOffer | null>(null);
  const [offerSource, setOfferSource] = useState<string>("");
  const [offerLoading, setOfferLoading] = useState(false);
  const [analytics, setAnalytics] = useState<Analytics>(persistedAnalytics);
  const [exportingPdf, setExportingPdf] = useState(false);
  const persistedPdfPrefs = useMemo(loadPdfPrefs, []);
  const [pdfPrefs, setPdfPrefs] = useState<PdfPrefs>(persistedPdfPrefs);

  // Field-level validation errors (Zod messages, keyed by field name)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Place-edit errors
  const [placeErrors, setPlaceErrors] = useState<{ city?: string; locality?: string }>({});

  function validateRule(): boolean {
    const res = merchantRuleSchema.safeParse({
      goal,
      maxDiscountPct: maxDiscount,
      itemHint: item,
      toneHint: tone,
    });
    if (res.success) {
      setFieldErrors({});
      return true;
    }
    const errs: Record<string, string> = {};
    for (const issue of res.error.issues) {
      const k = String(issue.path[0] ?? "form");
      if (!errs[k]) errs[k] = issue.message;
    }
    setFieldErrors(errs);
    log("error", `Validation failed · ${Object.values(errs).join(" · ")}`);
    pushFailure("validation", `Rules form: ${Object.values(errs).join(" · ")}`);
    return false;
  }

  function validatePlace(): boolean {
    const res = placeSchema.safeParse({ city: cityDraft, locality: localityDraft });
    if (res.success) { setPlaceErrors({}); return true; }
    const errs: { city?: string; locality?: string } = {};
    for (const issue of res.error.issues) {
      const k = String(issue.path[0] ?? "form") as "city" | "locality";
      if (!errs[k]) errs[k] = issue.message;
    }
    setPlaceErrors(errs);
    log("error", `Place validation failed · ${Object.values(errs).join(" · ")}`);
    pushFailure("validation", `Place editor: ${Object.values(errs).join(" · ")}`);
    return false;
  }

  // Persist PDF prefs whenever they change
  useEffect(() => { savePdfPrefs(pdfPrefs); }, [pdfPrefs]);

  // Activity log
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(0);
  function log(level: LogLevel, msg: string) {
    logIdRef.current += 1;
    setLogs((prev) => [...prev.slice(-49), { id: logIdRef.current, ts: Date.now(), level, msg }]);
  }
  function clearLogs() {
    setLogs([]);
  }

  /* ===== Offer history (per session, in-memory) ===== */
  const [history, setHistory] = useState<OfferHistoryEntry[]>([]);
  const historyIdRef = useRef(0);
  const [compareIds, setCompareIds] = useState<[number?, number?]>([]);

  function pushHistoryEntry(o: GeneratedOffer, source: string, atCtx: CityContext, atRule: MerchantRule) {
    historyIdRef.current += 1;
    const entry: OfferHistoryEntry = {
      id: historyIdRef.current,
      ts: Date.now(),
      offer: o,
      source,
      merchantName: atCtx.nearbyMerchant.name,
      merchantCategory: atCtx.nearbyMerchant.category,
      city: atCtx.city,
      rule: { ...atRule },
    };
    setHistory((prev) => [entry, ...prev].slice(0, 25));
  }
  function clearHistory() {
    setHistory([]);
    setCompareIds([]);
    log("info", "Cleared offer history.");
  }
  function toggleCompare(id: number) {
    setCompareIds(([a, b]) => {
      if (a === id) return [b, undefined];
      if (b === id) return [a, undefined];
      if (a === undefined) return [id, b];
      if (b === undefined) return [a, id];
      // Both filled — replace the older slot.
      return [b, id];
    });
  }

  /* ===== Failure aggregator (validation + server-call) ===== */
  const [failures, setFailures] = useState<Failure[]>([]);
  const failureIdRef = useRef(0);
  function pushFailure(source: FailureSource, message: string, retry?: () => void) {
    failureIdRef.current += 1;
    setFailures((prev) => [
      { id: failureIdRef.current, ts: Date.now(), source, message, retry },
      ...prev,
    ].slice(0, 12));
  }
  function dismissFailure(id: number) {
    setFailures((prev) => prev.filter((f) => f.id !== id));
  }
  function clearFailures() {
    setFailures([]);
  }

  // Last successful coords (kept ONLY in memory, only when privacyMode = false) — used for retry
  const lastCoordsRef = useRef<{ lat: number; lon: number } | null>(null);

  const rule: MerchantRule = { goal, maxDiscountPct: maxDiscount, itemHint: item, toneHint: tone };

  async function generateForContext(next: CityContext) {
    if (!validateRule()) {
      toast.error("Fix validation errors before generating", {
        description: "Check the Rules & goals form for highlighted fields.",
      });
      return;
    }
    setOfferLoading(true);
    log("info", "Generating offer with current context…");
    try {
      const res = await generateOffer({ data: { context: next, rule } });
      setOffer(res.offer);
      setOfferSource(res.source);
      pushHistoryEntry(res.offer, res.source, next, rule);
      log("ok", `Offer generated · source: ${res.source} · −${res.offer.discountPct}% on ${res.offer.itemName}`);
      if (res.source !== "ai") {
        // Non-AI source = some kind of fallback — surface it for diagnosis.
        fireAndForgetLog("warn", "offer-generation", `Used fallback source: ${res.source}`, {
          city: next.city,
          merchant: next.nearbyMerchant?.name,
          source: res.source,
        });
        pushFailure(
          "offer-generation",
          `AI fallback used (source: ${res.source}). Showing deterministic offer.`,
          () => generateForContext(next)
        );
      }
    } catch (e: any) {
      const msg = e?.message ?? "unknown error";
      log("error", `Offer generation failed: ${msg}`);
      fireAndForgetLog("error", "offer-generation", "Client-side offer call threw", {
        error: msg, city: next.city,
      });
      toast.error("Couldn't generate offer", { description: msg });
      pushFailure("offer-generation", msg, () => generateForContext(next));
    } finally {
      setOfferLoading(false);
    }
  }

  useEffect(() => {
    if (search.city) {
      log("info", `Hydrated from shared context · ${search.city}${search.locality ? " · " + search.locality : ""}`);
    }
    if (search.__invalid) {
      log("error", `Invalid share link · ${search.__invalid.reason}`);
    }
    if (persistedPrefs.radius || persistedPrefs.privacyMode !== undefined || persistedPrefs.lastMerchant) {
      log("info", `Restored saved prefs · radius ${persistedPrefs.radius ?? 400}m · privacy ${persistedPrefs.privacyMode === false ? "off" : "on"}${persistedPrefs.lastMerchant ? " · last merchant " + persistedPrefs.lastMerchant.name : ""}`);
    }
    // Hydrate context with last selected merchant from prefs (so the offer reflects it on initial render)
    if (persistedPrefs.lastMerchant) {
      const m = persistedPrefs.lastMerchant;
      const next: CityContext = {
        ...initialCtx,
        nearbyMerchant: {
          name: m.name, category: m.category, distanceM: m.distanceM,
          transactionDensity: m.transactionDensity, inventoryNote: initialCtx.nearbyMerchant.inventoryNote,
        },
      };
      setCtx(next);
      log("info", "Initial preview offer using last selected merchant.");
      generateForContext(next);
      return;
    }
    log("info", "Initial preview offer for default Stuttgart context.");
    generateForContext(initialCtx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist prefs whenever radius / privacy / selected merchant change
  useEffect(() => {
    const m = merchants.find((x) => x.id === selectedMerchantId) ?? null;
    const lastMerchant = m
      ? { id: m.id, name: m.name, category: m.category, distanceM: m.distanceM, transactionDensity: m.transactionDensity }
      : persistedPrefs.lastMerchant ?? null;
    savePrefs({ radius, privacyMode, lastMerchant });
  }, [radius, privacyMode, selectedMerchantId, merchants, persistedPrefs.lastMerchant]);

  // Persist analytics whenever they change
  useEffect(() => { saveAnalytics(analytics); }, [analytics]);

  /* Refresh displayed walking distance / walk time whenever radius,
     privacy mode, or the selected merchant changes. We re-resolve the
     selection from the current merchants list and re-sync ctx.nearbyMerchant
     so the UI badges (distance + walk-time) update immediately. */
  useEffect(() => {
    if (!selectedMerchantId) return;
    const m = merchants.find((x) => x.id === selectedMerchantId);
    if (!m) return;
    setCtx((prev) => {
      const same =
        prev.nearbyMerchant.name === m.name &&
        prev.nearbyMerchant.distanceM === m.distanceM &&
        prev.nearbyMerchant.transactionDensity === m.transactionDensity;
      if (same) return prev;
      return {
        ...prev,
        nearbyMerchant: {
          name: m.name,
          category: m.category,
          distanceM: m.distanceM,
          transactionDensity: m.transactionDensity,
          inventoryNote: prev.nearbyMerchant.inventoryNote,
        },
      };
    });
  }, [radius, privacyMode, selectedMerchantId, merchants]);

  /* ===== Analytics helpers ===== */
  function bumpAnalytics(merchantKey: string, name: string, category: string, kind: "regenerated" | "accepted" | "dismissed") {
    setAnalytics((prev) => {
      const existing = prev[merchantKey] ?? { name, category, regenerated: 0, accepted: 0, dismissed: 0 };
      return { ...prev, [merchantKey]: { ...existing, name, category, [kind]: existing[kind] + 1 } };
    });
  }
  function clearAnalytics() {
    setAnalytics({});
    log("info", "Cleared local analytics.");
  }
  function currentMerchantKey(): string {
    return selectedMerchantId ?? `ctx:${ctx.nearbyMerchant.name}`;
  }

  function startLocation() {
    setLocError("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocStatus("unavailable");
      log("warn", "Geolocation unavailable in this browser.");
      return;
    }
    setLocStatus("explaining");
    log("info", "Showing permission explainer to user.");
  }

  function confirmLocation() {
    setLocStatus("requesting");
    log("info", "Permission requested from browser.");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        log("ok", `User allowed location · accuracy ±${Math.round(pos.coords.accuracy)}m`);
        const { latitude, longitude } = pos.coords;
        if (!privacyMode) lastCoordsRef.current = { lat: latitude, lon: longitude };
        else lastCoordsRef.current = null;
        setLocStatus("fetching");
        setMerchantsStatus("loading");
        log("info", `Fetching weather, geocoding & merchants within ${radius}m…`);
        try {
          const res = await fetchLiveContext({
            data: { lat: latitude, lon: longitude, radiusM: radius, privacyMode },
          });
          setCtx(res.context);
          setCityDraft(res.context.city);
          setLocalityDraft(res.context.locality ?? "");
          log("ok", `Weather fetched · ${res.context.tempC}°C ${res.context.condition} in ${res.context.city}${res.context.locality ? " · " + res.context.locality : ""}`);

          if (res.merchantsError) {
            log("error", `Nearby merchants failed: ${res.merchantsError}`);
            setMerchants([]);
            setMerchantsError(res.merchantsError);
            setMerchantsStatus("failed");
            pushFailure("merchants", res.merchantsError, retryMerchants);
          } else if (res.merchants.length === 0) {
            log("warn", `No merchants found within ${radius}m.`);
            setMerchants([]);
            setMerchantsStatus("empty");
          } else {
            log("ok", `Loaded ${res.merchants.length} nearby merchants.`);
            setMerchants(res.merchants);
            setMerchantsStatus("ready");
            setSelectedMerchantId(res.merchants[0]?.id ?? null);
          }
          setLocStatus("ready");
          await generateForContext(res.context);
        } catch (e: any) {
          const msg = e?.message ?? "Could not fetch live context.";
          setLocError(msg);
          setLocStatus("error");
          setMerchantsStatus("failed");
          setMerchantsError(msg);
          log("error", `Live context fetch failed: ${msg}`);
          pushFailure("live-context", msg, confirmLocation);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setLocStatus("denied");
          log("warn", "User denied location permission.");
          fireAndForgetLog("warn", "geolocation", "Permission denied", { code: err.code });
          pushFailure("geolocation", "Permission denied — type your city manually or re-allow in browser settings.", startLocation);
        } else {
          const friendly =
            err.code === err.TIMEOUT
              ? "Your browser took too long to return a location. This often happens indoors or on desktop without GPS. Try again, or move closer to a window."
              : err.code === err.POSITION_UNAVAILABLE
              ? "Your device couldn't determine a position right now. Check that location services are on and try again."
              : err.message;
          setLocError(friendly);
          setLocStatus("error");
          log("error", `Geolocation error (code ${err.code}): ${err.message}`);
          fireAndForgetLog("error", "geolocation", `Geolocation error code ${err.code}`, {
            code: err.code, message: err.message,
          });
          pushFailure("geolocation", friendly, confirmLocation);
        }
      },
      { enableHighAccuracy: false, timeout: 30000, maximumAge: 5 * 60_000 }
    );
  }

  function cancelLocation() {
    setLocStatus("idle");
    setLocError("");
    log("info", "Location flow cancelled.");
  }

  async function retryMerchants() {
    if (!lastCoordsRef.current) {
      log("warn", "No cached coordinates to retry with — request location again.");
      return;
    }
    const { lat, lon } = lastCoordsRef.current;
    setMerchantsStatus("loading");
    setMerchantsError("");
    log("info", `Retrying merchant load within ${radius}m…`);
    try {
      const res = await fetchLiveContext({ data: { lat, lon, radiusM: radius, privacyMode } });
      if (res.merchantsError) {
        setMerchantsError(res.merchantsError);
        setMerchantsStatus("failed");
        log("error", `Retry failed: ${res.merchantsError}`);
        pushFailure("merchants", res.merchantsError, retryMerchants);
      } else if (res.merchants.length === 0) {
        setMerchants([]);
        setMerchantsStatus("empty");
        log("warn", `Retry returned 0 merchants within ${radius}m.`);
      } else {
        setMerchants(res.merchants);
        setMerchantsStatus("ready");
        setSelectedMerchantId(res.merchants[0]?.id ?? null);
        log("ok", `Retry succeeded · loaded ${res.merchants.length} merchants.`);
      }
    } catch (e: any) {
      setMerchantsError(e?.message ?? "Retry failed");
      setMerchantsStatus("failed");
      log("error", `Retry exception: ${e?.message ?? "unknown"}`);
      pushFailure("merchants", e?.message ?? "Retry failed", retryMerchants);
    }
  }

  function useSyntheticFallback() {
    const synth = makeSyntheticMerchants(ctx.city, radius);
    setMerchants(synth);
    setMerchantsStatus("synthetic");
    setSelectedMerchantId(synth[0]?.id ?? null);
    log("warn", `Using synthetic fallback · ${synth.length} demo merchants generated for ${ctx.city}.`);
  }

  function pickMerchant(m: NearbyMerchant) {
    setSelectedMerchantId(m.id);
    const next: CityContext = {
      ...ctx,
      nearbyMerchant: {
        name: m.name,
        category: m.category,
        distanceM: m.distanceM,
        transactionDensity: m.transactionDensity,
        inventoryNote: ctx.nearbyMerchant.inventoryNote,
      },
    };
    setCtx(next);
    log("info", `Selected merchant · ${m.name} (${m.distanceM}m, ${m.category}).`);
  }

  function regenerateForSelected() {
    log("info", "Regenerating offer for currently selected merchant…");
    bumpAnalytics(currentMerchantKey(), ctx.nearbyMerchant.name, ctx.nearbyMerchant.category, "regenerated");
    generateForContext(ctx);
  }

  function acceptCurrent() {
    bumpAnalytics(currentMerchantKey(), ctx.nearbyMerchant.name, ctx.nearbyMerchant.category, "accepted");
    log("ok", `Accepted offer for ${ctx.nearbyMerchant.name}.`);
  }
  function dismissCurrent() {
    bumpAnalytics(currentMerchantKey(), ctx.nearbyMerchant.name, ctx.nearbyMerchant.category, "dismissed");
    log("warn", `Dismissed offer for ${ctx.nearbyMerchant.name}.`);
  }

  function applyManualPlace() {
    if (!validatePlace()) {
      toast.error("Fix place errors", { description: "Check the highlighted fields." });
      return;
    }
    const next: CityContext = { ...ctx, city: cityDraft || ctx.city, locality: localityDraft || undefined };
    setCtx(next);
    setEditingPlace(false);
    log("info", `Manual place override · ${next.city}${next.locality ? " · " + next.locality : ""}.`);
    generateForContext(next);
  }

  // Filter merchants by both walking radius AND search query
  const filteredMerchants = useMemo(() => {
    const q = merchantQuery.trim().toLowerCase();
    return merchants
      .filter((m) => m.distanceM <= radius)
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q));
  }, [merchants, radius, merchantQuery]);

  // Share context link (city/locality + privacy only — NEVER coordinates)
  const [copied, setCopied] = useState(false);
  function buildShareUrl(): string {
    if (typeof window === "undefined") return "";
    const url = new URL(window.location.origin + "/merchant");
    if (ctx.city) url.searchParams.set("city", ctx.city);
    if (ctx.locality) url.searchParams.set("locality", ctx.locality);
    url.searchParams.set("privacy", privacyMode ? "1" : "0");
    return url.toString();
  }
  async function copyShareUrl() {
    const u = buildShareUrl();
    try {
      await navigator.clipboard.writeText(u);
      setCopied(true);
      log("ok", "Share-context link copied to clipboard.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      log("error", "Could not access clipboard — copy manually from the input.");
    }
  }

  /* ===== Recovery from invalid share link ===== */
  function recoverToLiveFlow() {
    setShareLinkError("");
    // Clean URL params client-side without a full reload
    if (typeof window !== "undefined") {
      window.history.replaceState({}, "", "/merchant");
    }
    log("ok", "Recovered to live flow · invalid share params discarded.");
  }

  /* ===== Share the current offer (Web Share API + clipboard fallback) ===== */
  const [offerShared, setOfferShared] = useState(false);
  function buildOfferShareText(o: GeneratedOffer): string {
    const url = buildShareUrl();
    return [
      `${o.emoji} ${o.headline}`,
      o.body,
      `−${o.discountPct}% on ${o.itemName} · €${o.priceBefore.toFixed(2)} → €${o.priceAfter.toFixed(2)}`,
      `Why now: ${o.reason}`,
      `At ${ctx.nearbyMerchant.name}, ${ctx.city} · valid ${o.validForMinutes} min`,
      `Open: ${url}`,
    ].join("\n");
  }
  async function shareCurrentOffer() {
    if (!offer) {
      toast.warning("No offer to share yet.");
      return;
    }
    const text = buildOfferShareText(offer);
    const url = buildShareUrl();
    const sharePayload: ShareData = {
      title: `City Wallet · ${ctx.nearbyMerchant.name}`,
      text,
      url,
    };
    // Native share sheet
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share(sharePayload);
        log("ok", "Offer shared via native share sheet.");
        setOfferShared(true);
        setTimeout(() => setOfferShared(false), 2000);
        return;
      } catch (e: any) {
        // User cancelled — not an error worth surfacing.
        if (e?.name === "AbortError") return;
        log("warn", `Native share failed, falling back to clipboard: ${e?.message ?? "unknown"}`);
      }
    }
    // Clipboard fallback
    try {
      await navigator.clipboard.writeText(text);
      setOfferShared(true);
      log("ok", "Offer copied to clipboard (no native share sheet available).");
      toast.success("Offer copied", { description: "Paste it into any chat or email." });
      setTimeout(() => setOfferShared(false), 2000);
    } catch (e: any) {
      log("error", `Could not copy offer: ${e?.message ?? "unknown"}`);
      toast.error("Couldn't share offer", { description: "Clipboard access was blocked." });
    }
  }

  /* ===== PDF export of the current offer ===== */
  async function exportOfferPdf() {
    if (!offer) {
      log("warn", "No offer available to export yet.");
      toast.warning("No offer available", { description: "Generate an offer first, then export." });
      return;
    }
    if (exportingPdf) return;
    setExportingPdf(true);
    const toastId = toast.loading("Generating receipt PDF…");
    // Yield to let the UI paint the disabled/spinner state before the heavy synchronous jsPDF work.
    await new Promise((r) => setTimeout(r, 30));
    try {
      const doc = new jsPDF({ unit: "pt", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 48;
      let y = margin;

      // helper: paginate when y nears the bottom
      const ensureSpace = (needed: number) => {
        if (y + needed > pageH - 60) {
          doc.addPage();
          y = margin;
        }
      };

      // Header bar
      doc.setFillColor(63, 81, 181); // indigo-ish
      doc.rect(0, 0, pageW, 70, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.text("City Wallet · Offer Receipt", margin, 32);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(`Generated ${new Date().toLocaleString()}`, margin, 52);

      y = 110;
      doc.setTextColor(20, 20, 30);

      // Merchant block
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.text(`${ctx.nearbyMerchant.name}`, margin, y);
      y += 18;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(90, 90, 100);
      doc.text(
        `${ctx.nearbyMerchant.category} · ${ctx.city}${ctx.locality ? " · " + ctx.locality : ""} · ${formatDistance(ctx.nearbyMerchant.distanceM)} (${formatWalkTime(ctx.nearbyMerchant.distanceM)})`,
        margin,
        y
      );
      y += 28;

      // Offer headline
      doc.setTextColor(20, 20, 30);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      const headlineLines = doc.splitTextToSize(`${offer.emoji}  ${offer.headline}`, pageW - margin * 2);
      doc.text(headlineLines, margin, y);
      y += headlineLines.length * 20 + 6;

      // Body
      doc.setFont("helvetica", "normal");
      doc.setFontSize(11);
      doc.setTextColor(60, 60, 70);
      const bodyLines = doc.splitTextToSize(offer.body, pageW - margin * 2);
      doc.text(bodyLines, margin, y);
      y += bodyLines.length * 15 + 18;

      // Discount + price
      doc.setDrawColor(220, 220, 230);
      doc.setLineWidth(0.5);
      doc.line(margin, y, pageW - margin, y);
      y += 22;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.setTextColor(20, 130, 90);
      doc.text(`-${offer.discountPct}%`, margin, y);
      doc.setTextColor(20, 20, 30);
      doc.text(`${offer.itemName}`, margin + 60, y);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(11);
      doc.setTextColor(90, 90, 100);
      doc.text(`EUR ${offer.priceBefore.toFixed(2)} -> EUR ${offer.priceAfter.toFixed(2)}`, pageW - margin, y, { align: "right" });
      y += 18;
      doc.text(`Valid for ${offer.validForMinutes} minutes · Tone: ${offer.tone}`, margin, y);
      y += 26;

      // Why now
      if (pdfPrefs.includeWhyNow) {
        const reasonLines = doc.splitTextToSize(offer.reason, pageW - margin * 2 - 20);
        const reasonH = reasonLines.length * 14 + 26;
        ensureSpace(reasonH + 24);
        doc.setFillColor(245, 246, 250);
        doc.roundedRect(margin, y, pageW - margin * 2, reasonH, 6, 6, "F");
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        doc.setTextColor(63, 81, 181);
        doc.text("WHY NOW", margin + 12, y + 16);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(60, 60, 70);
        doc.text(reasonLines, margin + 12, y + 32);
        y += reasonH + 24;
      }

      // Context summary
      if (pdfPrefs.includeContext) {
        ensureSpace(180);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(20, 20, 30);
        doc.text("Context summary", margin, y);
        y += 16;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(60, 60, 70);
        const ctxRows: [string, string][] = [
          ["City", ctx.city],
          ["Neighborhood", ctx.locality ?? "—"],
          ["Weather", `${ctx.tempC}°C · ${ctx.condition}`],
          ["When", `${ctx.weekday} ${String(ctx.hour).padStart(2, "0")}:00`],
          ["User intent", ctx.userIntent],
          ["Transaction density", `${Math.round(ctx.nearbyMerchant.transactionDensity * 100)}%`],
          ["Walking distance", `${formatDistance(ctx.nearbyMerchant.distanceM)} (${formatWalkTime(ctx.nearbyMerchant.distanceM)})`],
          ["Privacy mode", privacyMode ? "On (coords discarded)" : "Off"],
          ["Offer source", offerSource || "n/a"],
        ];
        for (const [k, v] of ctxRows) {
          ensureSpace(16);
          doc.setFont("helvetica", "bold");
          doc.text(k, margin, y);
          doc.setFont("helvetica", "normal");
          doc.text(String(v), margin + 140, y);
          y += 14;
        }
        y += 12;
      }

      // Merchant rules
      if (pdfPrefs.includeRules) {
        ensureSpace(110);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(20, 20, 30);
        doc.text("Merchant rules applied", margin, y);
        y += 16;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(60, 60, 70);
        const ruleRows: [string, string][] = [
          ["Goal", goal],
          ["Max discount", `${maxDiscount}%`],
          ["Item hint", item || "—"],
          ["Tone hint", tone],
        ];
        for (const [k, v] of ruleRows) {
          ensureSpace(16);
          doc.setFont("helvetica", "bold");
          doc.text(k, margin, y);
          doc.setFont("helvetica", "normal");
          doc.text(String(v), margin + 140, y);
          y += 14;
        }
        y += 12;
      }

      // Your actions (per-merchant analytics for the selected merchant)
      if (pdfPrefs.includeActions) {
        ensureSpace(140);
        const stat = analytics[currentMerchantKey()];
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.setTextColor(20, 20, 30);
        doc.text("Your actions", margin, y);
        y += 16;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        doc.setTextColor(60, 60, 70);
        if (!stat) {
          doc.text("No actions recorded yet for this merchant on this device.", margin, y);
          y += 16;
        } else {
          const decided = stat.accepted + stat.dismissed;
          const rate = decided > 0 ? Math.round((stat.accepted / decided) * 100) : 0;
          const actionRows: [string, string][] = [
            ["Regenerated", String(stat.regenerated)],
            ["Accepted", String(stat.accepted)],
            ["Dismissed", String(stat.dismissed)],
            ["Decisions", String(decided)],
            ["Accept rate", decided > 0 ? `${rate}%` : "n/a"],
          ];
          for (const [k, v] of actionRows) {
            ensureSpace(16);
            doc.setFont("helvetica", "bold");
            doc.text(k, margin, y);
            doc.setFont("helvetica", "normal");
            doc.text(String(v), margin + 140, y);
            y += 14;
          }
        }
      }

      // Footer
      const totalPages = doc.getNumberOfPages();
      for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setFontSize(8);
        doc.setTextColor(140, 140, 150);
        doc.text(
          "City Wallet · MIT Hackathon · Powered by DSV-Gruppe (Deutscher Sparkassenverlag)",
          pageW / 2,
          pageH - 24,
          { align: "center" }
        );
      }

      const slug = ctx.nearbyMerchant.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase().replace(/^-|-$/g, "");
      doc.save(`city-wallet-offer-${slug || "receipt"}.pdf`);
      log("ok", "Offer receipt exported as PDF.");
      toast.success("Receipt download started", { id: toastId, description: `city-wallet-offer-${slug || "receipt"}.pdf` });
    } catch (e: any) {
      log("error", `PDF export failed: ${e?.message ?? "unknown error"}`);
      toast.error("PDF export failed", { id: toastId, description: e?.message ?? "Unknown error" });
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="flex flex-wrap items-end justify-between gap-4 sm:gap-6">
          <div>
            <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Merchant portal · S-Markt &amp; Mehrwert</p>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-3xl lg:text-4xl">
              {ctx.nearbyMerchant.name}, {ctx.city}
            </h1>
            <p className="mt-1 text-muted-foreground">Set the rules. The AI writes the offers.</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2 shadow-card">
            <div className={`h-2.5 w-2.5 rounded-full ${active ? "bg-success animate-pulse-ring" : "bg-muted-foreground"}`} />
            <span className="text-sm font-medium">{active ? "Live · generating" : "Paused"}</span>
            <button onClick={() => setActive(!active)} className="rounded-md border border-border px-2 py-1 text-xs">{active ? "Pause" : "Resume"}</button>
          </div>
        </div>

        {/* LIVE MERCHANT DASHBOARD: aggregate accept/redeem rates + revenue uplift */}
        <div className="mt-6">
          <MerchantStatsPanel merchantName={ctx.nearbyMerchant.name} />
        </div>

        {/* ERROR SUMMARY PANEL — recent validation + server-call failures */}
        <ErrorSummaryPanel
          failures={failures}
          onDismiss={dismissFailure}
          onClearAll={clearFailures}
        />

        {/* SHARE-LINK VALIDATION BANNER */}
        {shareLinkError && (
          <div className="mt-6 flex items-start gap-4 rounded-2xl border border-warning/40 bg-warning/10 p-4 shadow-card">
            <span className="mt-0.5 text-lg">⚠️</span>
            <div className="min-w-0 flex-1">
              <p className="font-display text-sm font-semibold text-[oklch(0.45_0.16_75)]">
                That share-context link looks off
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {shareLinkError} Falling back to demo context — you can still use the live flow below.
              </p>
              {search.__invalid && (
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  received: city={JSON.stringify(search.__invalid.raw.city)} · locality={JSON.stringify(search.__invalid.raw.locality)} · privacy={JSON.stringify(search.__invalid.raw.privacy)}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={recoverToLiveFlow}
                  className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated"
                >
                  Continue with live flow
                </button>
                <button
                  onClick={() => setShareLinkError("")}
                  className="rounded-md border border-border bg-background px-3 py-1.5 text-xs"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* LIVE LOCATION + CONTEXT CARD */}
        <section className="mt-8 grid gap-6 md:grid-cols-2">
          <LocationCard
            status={locStatus}
            privacyMode={privacyMode}
            setPrivacyMode={(b) => { setPrivacyMode(b); log("info", `Privacy mode ${b ? "enabled" : "disabled"}.`); }}
            radius={radius}
            setRadius={(n) => { setRadius(n); log("info", `Walking radius set to ${n}m.`); }}
            error={locError}
            onStart={startLocation}
            onConfirm={confirmLocation}
            onCancel={cancelLocation}
          />
          <ContextCard
            ctx={ctx}
            editing={editingPlace}
            cityDraft={cityDraft}
            localityDraft={localityDraft}
            setCityDraft={setCityDraft}
            setLocalityDraft={setLocalityDraft}
            onEdit={() => setEditingPlace(true)}
            onApply={applyManualPlace}
            onCancel={() => {
              setEditingPlace(false);
              setCityDraft(ctx.city);
              setLocalityDraft(ctx.locality ?? "");
              setPlaceErrors({});
            }}
            isLive={locStatus === "ready"}
            placeErrors={placeErrors}
          />
        </section>

        {/* ACTIVITY LOG + SHARE LINK */}
        <section className="mt-6 grid gap-6 md:grid-cols-2">
          <ActivityLog logs={logs} onClear={clearLogs} />
          <ShareContextCard
            url={buildShareUrl()}
            city={ctx.city}
            locality={ctx.locality}
            privacyMode={privacyMode}
            copied={copied}
            onCopy={copyShareUrl}
          />
        </section>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <KPI label="Offers generated · 7d" value="1,284" delta="+18%" />
          <KPI label="Accept rate" value="34.2%" delta="+9.1pp vs static coupons" />
          <KPI label="Cashback paid · 7d" value="€312.40" delta="Avg basket +€4.20" />
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[440px_1fr]">
          <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">Rules &amp; goals</h2>
            <p className="text-sm text-muted-foreground">You set guardrails. The AI handles the creative.</p>

            <div className="mt-5 space-y-4">
              <Field label="Goal">
                <select
                  value={goal}
                  onChange={(e) => { setGoal(e.target.value); if (fieldErrors.goal) setFieldErrors({ ...fieldErrors, goal: "" }); }}
                  aria-invalid={!!fieldErrors.goal}
                  aria-describedby={fieldErrors.goal ? "goal-error" : undefined}
                  className={`w-full rounded-md border bg-background px-3 py-2 text-sm ${fieldErrors.goal ? "border-destructive" : "border-border"}`}
                >
                  <option>Fill quiet lunch hour</option>
                  <option>Move surplus inventory before close</option>
                  <option>Drive first-time visitors</option>
                  <option>Reward returning customers</option>
                </select>
                {fieldErrors.goal && <p id="goal-error" role="alert" className="mt-1 text-[11px] text-destructive">{fieldErrors.goal}</p>}
              </Field>

              <Field label={`Max discount: ${maxDiscount}%`}>
                <input
                  type="range" min={5} max={40} value={maxDiscount}
                  onChange={(e) => setMaxDiscount(+e.target.value)}
                  aria-invalid={!!fieldErrors.maxDiscountPct}
                  aria-describedby={fieldErrors.maxDiscountPct ? "maxd-error" : undefined}
                  className="w-full accent-[oklch(0.55_0.22_262)]"
                />
                {fieldErrors.maxDiscountPct && <p id="maxd-error" role="alert" className="mt-1 text-[11px] text-destructive">{fieldErrors.maxDiscountPct}</p>}
              </Field>

              <Field label="Item hint (optional)">
                <input
                  value={item}
                  onChange={(e) => { setItem(e.target.value); if (fieldErrors.itemHint) setFieldErrors({ ...fieldErrors, itemHint: "" }); }}
                  maxLength={120}
                  aria-invalid={!!fieldErrors.itemHint}
                  aria-describedby={fieldErrors.itemHint ? "item-error" : undefined}
                  className={`w-full rounded-md border bg-background px-3 py-2 text-sm ${fieldErrors.itemHint ? "border-destructive" : "border-border"}`}
                />
                {fieldErrors.itemHint && <p id="item-error" role="alert" className="mt-1 text-[11px] text-destructive">{fieldErrors.itemHint}</p>}
              </Field>

              <Field label="Tone">
                <div className="flex gap-2">
                  {(["warm","playful","factual"] as const).map((t) => (
                    <button key={t} onClick={() => setTone(t)} className={`flex-1 rounded-md border px-3 py-1.5 text-xs capitalize transition ${tone === t ? "border-brand bg-brand text-brand-foreground" : "border-border bg-background"}`}>{t}</button>
                  ))}
                </div>
              </Field>

              <Field label="Active context triggers">
                <div className="flex flex-wrap gap-1.5">
                  {["cold weather","rain","low transaction density","weekday lunch","local event nearby"].map((t) => (
                    <span key={t} className="rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[11px]">{t}</span>
                  ))}
                </div>
              </Field>
            </div>

            <button
              onClick={() => generateForContext(ctx)}
              disabled={offerLoading}
              className="mt-6 w-full rounded-lg bg-gradient-brand py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated disabled:opacity-60"
            >
              {offerLoading ? "Regenerating…" : "Save & regenerate offer"}
            </button>
          </section>

          <section className="space-y-6">
            {/* LIVE GENERATED OFFER */}
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold">Live offer for this context</h2>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {offerLoading ? "generating…" : offer ? `source: ${offerSource}` : "awaiting context"}
                </span>
              </div>
              {offer ? (
                <div className="mt-4">
                  <div className="flex items-start gap-3">
                    <div className="text-3xl">{offer.emoji}</div>
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-xl font-semibold leading-snug">{offer.headline}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{offer.body}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-success">−{offer.discountPct}%</span>
                    <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.itemName}</span>
                    <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.tone}</span>
                    <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.validForMinutes} min</span>
                    <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">€{offer.priceBefore.toFixed(2)} → €{offer.priceAfter.toFixed(2)}</span>
                  </div>
                  <p className="mt-3 rounded-lg border border-dashed border-border bg-secondary/40 p-3 text-xs text-muted-foreground">
                    <span className="font-semibold uppercase tracking-widest text-brand">Why now · </span>{offer.reason}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      onClick={acceptCurrent}
                      className="rounded-md bg-success/15 px-3 py-1.5 text-xs font-semibold text-success hover:bg-success/25"
                    >
                      ✓ Mark accepted
                    </button>
                    <button
                      onClick={dismissCurrent}
                      className="rounded-md border border-border bg-background px-3 py-1.5 text-xs hover:bg-secondary/60"
                    >
                      ✕ Mark dismissed
                    </button>
                    <button
                      onClick={shareCurrentOffer}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs hover:bg-secondary/60"
                      aria-label="Share this offer"
                    >
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v14" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      {offerShared ? "✓ Shared" : "Share"}
                    </button>
                    <button
                      onClick={exportOfferPdf}
                      disabled={exportingPdf}
                      aria-busy={exportingPdf}
                      className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {exportingPdf ? (
                        <>
                          <span
                            className="h-3 w-3 animate-spin rounded-full border-2 border-brand-foreground/40 border-t-brand-foreground"
                            aria-hidden="true"
                          />
                          <span>Generating PDF…</span>
                        </>
                      ) : (
                        <>⬇ Export receipt PDF</>
                      )}
                    </button>
                  </div>
                  {/* PDF export preferences (persisted) */}
                  <div className="mt-3 rounded-md border border-dashed border-border bg-secondary/30 px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">PDF receipt sections</p>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[11px]">
                      <PdfToggle
                        label="Why now"
                        checked={pdfPrefs.includeWhyNow}
                        onChange={(v) => setPdfPrefs({ ...pdfPrefs, includeWhyNow: v })}
                      />
                      <PdfToggle
                        label="Context summary"
                        checked={pdfPrefs.includeContext}
                        onChange={(v) => setPdfPrefs({ ...pdfPrefs, includeContext: v })}
                      />
                      <PdfToggle
                        label="Merchant rules"
                        checked={pdfPrefs.includeRules}
                        onChange={(v) => setPdfPrefs({ ...pdfPrefs, includeRules: v })}
                      />
                      <PdfToggle
                        label="Your actions"
                        checked={pdfPrefs.includeActions}
                        onChange={(v) => setPdfPrefs({ ...pdfPrefs, includeActions: v })}
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 h-24 rounded-lg shimmer" />
              )}
            </div>

            {/* NEARBY MERCHANTS — search + radius presets + retry/fallback */}
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg font-semibold">Nearby merchants</h2>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {merchantsStatus === "ready" || merchantsStatus === "synthetic"
                    ? `${filteredMerchants.length} of ${merchants.length} · within ${radius}m`
                    : merchantsStatus === "loading"
                    ? "loading…"
                    : merchantsStatus === "failed"
                    ? "load failed"
                    : merchantsStatus === "empty"
                    ? "0 found"
                    : "use live location"}
                </span>
              </div>

              {/* Radius presets */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">Radius</span>
                {RADIUS_PRESETS.map((r) => (
                  <button
                    key={r}
                    onClick={() => { setRadius(r); log("info", `Walking radius preset · ${r}m.`); }}
                    className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                      radius === r
                        ? "border-brand bg-brand text-brand-foreground"
                        : "border-border bg-background hover:bg-secondary/60"
                    }`}
                  >
                    {r}m
                  </button>
                ))}
                <span className="ml-auto text-xs text-muted-foreground">current: {radius}m</span>
              </div>

              {/* Search box */}
              <div className="mt-3">
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">🔍</span>
                  <input
                    value={merchantQuery}
                    onChange={(e) => setMerchantQuery(e.target.value)}
                    placeholder="Filter by name or category (e.g. café, pizza, Müller)…"
                    className="w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm"
                  />
                  {merchantQuery && (
                    <button
                      onClick={() => setMerchantQuery("")}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-0.5 text-xs text-muted-foreground hover:bg-secondary"
                    >
                      clear
                    </button>
                  )}
                </div>
              </div>

              {/* Status / list */}
              <div className="mt-4">
                {merchantsStatus === "idle" && (
                  <p className="text-sm text-muted-foreground">
                    Tap <span className="font-medium text-foreground">Use live location</span> above to load real merchants near you.
                  </p>
                )}

                {merchantsStatus === "loading" && (
                  <div className="space-y-2">
                    <div className="h-12 rounded-lg shimmer" />
                    <div className="h-12 rounded-lg shimmer" />
                    <div className="h-12 rounded-lg shimmer" />
                  </div>
                )}

                {merchantsStatus === "empty" && (
                  <div className="rounded-lg border border-border bg-background p-4 text-sm">
                    <p className="font-medium">No merchants found within {radius}m.</p>
                    <p className="mt-1 text-xs text-muted-foreground">Try a larger radius preset above, or load demo merchants.</p>
                    <button onClick={useSyntheticFallback} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">
                      Load synthetic merchants
                    </button>
                  </div>
                )}

                {merchantsStatus === "failed" && (
                  <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
                    <p className="font-medium text-destructive">Couldn't load nearby merchants.</p>
                    <p className="mt-1 text-xs text-muted-foreground">{merchantsError || "OpenStreetMap (Overpass) didn't respond."}</p>
                    <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground space-y-1">
                      <li>The Overpass API may be temporarily rate-limited.</li>
                      <li>Try again in a moment, or use the synthetic fallback to keep demoing.</li>
                    </ul>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button onClick={retryMerchants} className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground">
                        Retry
                      </button>
                      <button onClick={useSyntheticFallback} className="rounded-md border border-border bg-background px-3 py-1.5 text-xs">
                        Use synthetic fallback
                      </button>
                    </div>
                  </div>
                )}

                {(merchantsStatus === "ready" || merchantsStatus === "synthetic") && (
                  <>
                    {merchantsStatus === "synthetic" && (
                      <p className="mb-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-[oklch(0.45_0.16_75)]">
                        Showing <b>synthetic demo merchants</b> for {ctx.city} — real OSM data unavailable.
                      </p>
                    )}
                    {filteredMerchants.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        No merchants match “{merchantQuery}” within {radius}m.
                      </p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {filteredMerchants.map((m) => (
                          <li key={m.id}>
                            <div className={`flex items-center justify-between gap-4 py-3 ${selectedMerchantId === m.id ? "bg-brand-soft/30 -mx-2 px-2 rounded" : ""}`}>
                              <button onClick={() => pickMerchant(m)} className="min-w-0 flex-1 text-left">
                                <p className="truncate font-medium">{m.name}</p>
                                <p className="text-xs text-muted-foreground">
                                  <span className="capitalize">{m.category}</span> · density {Math.round(m.transactionDensity * 100)}%
                                </p>
                                <p className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                                  <span className="rounded-full border border-border bg-background px-1.5 py-0.5 font-medium text-foreground">
                                    📍 {formatDistance(m.distanceM)}
                                  </span>
                                  <span className="rounded-full border border-border bg-background px-1.5 py-0.5">
                                    🚶 {formatWalkTime(m.distanceM)}
                                  </span>
                                </p>
                              </button>
                              {selectedMerchantId === m.id ? (
                                <button
                                  onClick={regenerateForSelected}
                                  disabled={offerLoading}
                                  className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground disabled:opacity-60"
                                >
                                  {offerLoading ? "…" : "Regenerate offer"}
                                </button>
                              ) : (
                                <button onClick={() => pickMerchant(m)} className="rounded-md border border-border bg-background px-3 py-1.5 text-xs">
                                  Select
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* ACTIONS ANALYTICS PANEL */}
            <ActionsAnalyticsPanel
              analytics={analytics}
              onClear={clearAnalytics}
              selectedKey={currentMerchantKey()}
            />

            {/* OFFER HISTORY / VERSIONING */}
            <OfferHistoryPanel
              history={history}
              compareIds={compareIds}
              onToggleCompare={toggleCompare}
              onClear={clearHistory}
              onShare={(o: GeneratedOffer) => {
                // Re-use the share helper but for an arbitrary historical offer.
                const text = buildOfferShareText(o);
                if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
                  navigator.share({ title: `City Wallet · ${ctx.nearbyMerchant.name}`, text, url: buildShareUrl() }).catch(() => {});
                } else {
                  navigator.clipboard?.writeText(text).then(
                    () => toast.success("Historical offer copied"),
                    () => toast.error("Couldn't copy")
                  );
                }
              }}
            />

            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold">7-day performance</h2>
                <span className="text-[11px] uppercase tracking-widest text-muted-foreground">accept rate by hour</span>
              </div>
              <BarChart />
              <div className="mt-3 grid grid-cols-3 gap-3 text-xs text-muted-foreground">
                <Legend color="oklch(0.55 0.22 262)" label="City Wallet (generated)" />
                <Legend color="oklch(0.78 0.16 75)" label="Static coupons (last quarter)" />
                <Legend color="oklch(0.7 0.17 158)" label="Net-new customers" />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <h2 className="font-display text-lg font-semibold">Recent offers (auto-generated)</h2>
              <ul className="mt-4 divide-y divide-border">
                {RECENT.map((o) => (
                  <li key={o.id} className="flex items-center justify-between py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{o.headline}</p>
                      <p className="text-xs text-muted-foreground">{o.context} · {o.discount}</p>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-muted-foreground">{o.shown} shown</span>
                      <span className={`rounded-full px-2 py-0.5 font-semibold ${o.accept >= 0.3 ? "bg-success/15 text-success" : "bg-warning/15 text-[oklch(0.55_0.16_75)]"}`}>{Math.round(o.accept * 100)}% accepted</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

/* === Activity log === */

function fmtTime(ts: number) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function ActivityLog({ logs, onClear }: { logs: LogEntry[]; onClear: () => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [logs.length]);
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Activity log</h2>
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">{logs.length} events</span>
          <button onClick={onClear} className="rounded-md border border-border px-2 py-0.5 text-[11px]">Clear</button>
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">Step-by-step trace of permission, fetches and offer generation.</p>
      <div ref={scrollRef} className="mt-3 max-h-64 overflow-y-auto rounded-lg border border-border bg-background font-mono text-[11px]">
        {logs.length === 0 ? (
          <p className="p-3 text-muted-foreground">No activity yet — interact with the page to populate the log.</p>
        ) : (
          <ul className="divide-y divide-border">
            {logs.map((l) => (
              <li key={l.id} className="flex items-start gap-2 px-3 py-1.5">
                <span className="shrink-0 text-muted-foreground">{fmtTime(l.ts)}</span>
                <span className={`shrink-0 rounded px-1.5 text-[10px] font-bold uppercase ${
                  l.level === "ok" ? "bg-success/15 text-success"
                  : l.level === "warn" ? "bg-warning/15 text-[oklch(0.45_0.16_75)]"
                  : l.level === "error" ? "bg-destructive/15 text-destructive"
                  : "bg-secondary text-foreground"
                }`}>{l.level}</span>
                <span className="min-w-0 break-words">{l.msg}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/* === Share-context card === */

function ShareContextCard({
  url, city, locality, privacyMode, copied, onCopy,
}: {
  url: string;
  city: string;
  locality?: string;
  privacyMode: boolean;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Share context link</h2>
        <span className="text-[10px] uppercase tracking-widest text-success">no coordinates</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Shares only city, neighborhood and your privacy-mode preference. Coordinates and merchant selection are never included.
      </p>

      <div className="mt-3 grid gap-2 sm:grid-cols-3 text-xs">
        <Pill label="City" value={city || "—"} />
        <Pill label="Locality" value={locality || "—"} />
        <Pill label="Privacy" value={privacyMode ? "on" : "off"} />
      </div>

      <div className="mt-3 flex gap-2">
        <input
          readOnly
          value={url}
          className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-[11px]"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          onClick={onCopy}
          className="shrink-0 rounded-lg bg-gradient-brand px-3 py-2 text-sm font-semibold text-brand-foreground shadow-elevated"
        >
          {copied ? "✓ Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Opening this link later restores city, locality and the privacy-mode toggle — you'll still need to grant location again to load real merchants.
      </p>
    </div>
  );
}

function Pill({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-background px-2.5 py-1.5">
      <p className="text-[9px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="truncate text-sm font-medium">{value}</p>
    </div>
  );
}

/* === Actions analytics panel === */

function ActionsAnalyticsPanel({
  analytics,
  onClear,
  selectedKey,
}: {
  analytics: Analytics;
  onClear: () => void;
  selectedKey: string;
}) {
  const rows = Object.entries(analytics)
    .map(([id, s]) => {
      const shown = s.regenerated + s.accepted + s.dismissed;
      const decided = s.accepted + s.dismissed;
      const acceptRate = decided > 0 ? s.accepted / decided : 0;
      return { id, ...s, shown, decided, acceptRate };
    })
    .sort((a, b) => {
      // Pin selected merchant to top, then sort by total shown
      if (a.id === selectedKey && b.id !== selectedKey) return -1;
      if (b.id === selectedKey && a.id !== selectedKey) return 1;
      return b.shown - a.shown;
    });

  const totals = rows.reduce(
    (acc, r) => ({
      regenerated: acc.regenerated + r.regenerated,
      accepted: acc.accepted + r.accepted,
      dismissed: acc.dismissed + r.dismissed,
    }),
    { regenerated: 0, accepted: 0, dismissed: 0 }
  );
  const totalDecided = totals.accepted + totals.dismissed;
  const overallRate = totalDecided > 0 ? totals.accepted / totalDecided : 0;

  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold">Actions analytics</h2>
          <p className="text-xs text-muted-foreground">
            Per-merchant accept / regenerate / dismiss tracked locally on this device.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">{rows.length} merchants</span>
          {rows.length > 0 && (
            <button onClick={onClear} className="rounded-md border border-border px-2 py-0.5 text-[11px]">Reset</button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border bg-secondary/40 p-4 text-sm text-muted-foreground">
          No actions recorded yet. Hit <b>Regenerate offer</b>, <b>Mark accepted</b> or <b>Mark dismissed</b> to populate this panel.
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <MiniStat label="Regenerated" value={String(totals.regenerated)} />
            <MiniStat label="Accepted" value={String(totals.accepted)} tone="success" />
            <MiniStat label="Dismissed" value={String(totals.dismissed)} tone="muted" />
            <MiniStat
              label={`Overall accept rate (${totalDecided} ${totalDecided === 1 ? "decision" : "decisions"})`}
              value={totalDecided > 0 ? `${Math.round(overallRate * 100)}%` : "—"}
              tone="brand"
            />
          </div>

          <div className="mt-5 max-h-80 overflow-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-secondary/80 text-[10px] uppercase tracking-widest text-muted-foreground backdrop-blur">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Merchant</th>
                  <th className="px-3 py-2 text-right font-medium">Regen</th>
                  <th className="px-3 py-2 text-right font-medium">Accept</th>
                  <th className="px-3 py-2 text-right font-medium">Dismiss</th>
                  <th className="px-3 py-2 text-right font-medium">Accept rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.id} className={r.id === selectedKey ? "bg-brand-soft/30" : ""}>
                    <td className="px-3 py-2">
                      <p className="font-medium">
                        {r.name}
                        {r.id === selectedKey && (
                          <span className="ml-2 rounded-full bg-brand/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-brand">
                            selected
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-muted-foreground capitalize">{r.category}</p>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.regenerated}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-success">{r.accepted}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{r.dismissed}</td>
                    <td className="px-3 py-2 text-right">
                      {r.decided === 0 ? (
                        <span className="text-[11px] text-muted-foreground">no decisions yet</span>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          <div className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary">
                            <div
                              className={`h-full ${r.acceptRate >= 0.3 ? "bg-success" : "bg-warning"}`}
                              style={{ width: `${Math.round(r.acceptRate * 100)}%` }}
                            />
                          </div>
                          <span className="w-10 text-right tabular-nums text-xs font-semibold">
                            {Math.round(r.acceptRate * 100)}%
                          </span>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Showing all {rows.length} {rows.length === 1 ? "merchant" : "merchants"} · scroll to see more.
          </p>
        </>
      )}
    </div>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: "success" | "brand" | "muted" }) {
  const cls =
    tone === "success" ? "text-success"
    : tone === "brand" ? "text-brand"
    : tone === "muted" ? "text-muted-foreground"
    : "text-foreground";
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className={`mt-1 font-display text-2xl font-semibold tabular-nums ${cls}`}>{value}</p>
    </div>
  );
}

/* === Live location card with step-by-step explainer === */

function LocationCard({
  status,
  privacyMode,
  setPrivacyMode,
  radius,
  setRadius,
  error,
  onStart,
  onConfirm,
  onCancel,
}: {
  status: LocStatus;
  privacyMode: boolean;
  setPrivacyMode: (b: boolean) => void;
  radius: number;
  setRadius: (n: number) => void;
  error: string;
  onStart: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Live location</h2>
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {status === "ready" ? "active" : status === "denied" ? "denied" : "off"}
        </span>
      </div>

      {/* Privacy toggle */}
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-background p-3">
        <input
          type="checkbox"
          checked={privacyMode}
          onChange={(e) => setPrivacyMode(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[oklch(0.55_0.22_262)]"
        />
        <div className="min-w-0">
          <p className="text-sm font-medium">Privacy mode {privacyMode ? "· on" : "· off"}</p>
          <p className="text-xs text-muted-foreground">
            Your coordinates are sent once to look up weather & nearby merchants, then discarded — never stored, never logged with your account.
          </p>
        </div>
      </label>

      {/* Radius */}
      <div className="mt-4">
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Walking radius</span>
          <span className="font-medium">{radius}m</span>
        </div>
        <input
          type="range"
          min={100}
          max={1500}
          step={50}
          value={radius}
          onChange={(e) => setRadius(+e.target.value)}
          className="mt-1.5 w-full accent-[oklch(0.55_0.22_262)]"
        />
      </div>

      {/* States */}
      {status === "idle" && (
        <button
          onClick={onStart}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-brand px-3 py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated"
        >
          📍 Use live location
        </button>
      )}

      {status === "explaining" && (
        <div className="mt-5 space-y-3 rounded-lg border border-brand/40 bg-brand-soft/40 p-4">
          <p className="font-display text-sm font-semibold">Before we ask your browser…</p>
          <ol className="space-y-2 text-xs text-foreground">
            <Step n={1}>Your browser will show a permission prompt. Tap <b>Allow</b>.</Step>
            <Step n={2}>We send the coordinates <em>once</em> to fetch weather + nearby cafés/restaurants.</Step>
            <Step n={3}>{privacyMode ? "Privacy mode on — coordinates are not stored anywhere." : "Coordinates may be cached for this session."}</Step>
            <Step n={4}>You can edit the detected place manually if it's wrong.</Step>
          </ol>
          <div className="flex gap-2">
            <button onClick={onConfirm} className="flex-1 rounded-lg bg-gradient-brand px-3 py-2 text-sm font-semibold text-brand-foreground">Continue</button>
            <button onClick={onCancel} className="rounded-lg border border-border px-3 py-2 text-sm">Cancel</button>
          </div>
        </div>
      )}

      {(status === "requesting" || status === "fetching") && (
        <div className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-background p-4 text-sm">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
          {status === "requesting" ? "Waiting for your browser permission…" : "Fetching weather, geocoding & nearby merchants…"}
        </div>
      )}

      {status === "ready" && (
        <div className="mt-5 rounded-lg border border-success/40 bg-success/10 p-4 text-sm">
          <p className="font-medium text-success">Location active · offer is live.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {privacyMode ? "Coordinates were used once and immediately discarded." : "Coordinates cached for this session."}
          </p>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Refresh location</button>
        </div>
      )}

      {status === "denied" && (
        <div className="mt-5 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Location permission denied.</p>
          <p className="mt-1 text-xs text-muted-foreground">No problem — you can:</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground space-y-1">
            <li>Type your city &amp; neighborhood manually in the context card.</li>
            <li>Or re-enable location in your browser site settings, then retry.</li>
          </ul>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Try again</button>
        </div>
      )}

      {status === "unavailable" && (
        <div className="mt-5 rounded-lg border border-border bg-background p-4 text-sm">
          <p className="font-medium">Geolocation isn't supported in this browser.</p>
          <p className="mt-1 text-xs text-muted-foreground">Edit the context card manually to continue.</p>
        </div>
      )}

      {status === "error" && (
        <div className="mt-5 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Couldn't fetch location.</p>
          <p className="mt-1 text-xs text-muted-foreground">{error || "Unknown error."}</p>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Retry</button>
        </div>
      )}
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-brand-foreground">{n}</span>
      <span>{children}</span>
    </li>
  );
}

/* === Detected context card with manual override === */

function ContextCard({
  ctx,
  editing,
  cityDraft,
  localityDraft,
  setCityDraft,
  setLocalityDraft,
  onEdit,
  onApply,
  onCancel,
  isLive,
  placeErrors,
}: {
  ctx: CityContext;
  editing: boolean;
  cityDraft: string;
  localityDraft: string;
  setCityDraft: (v: string) => void;
  setLocalityDraft: (v: string) => void;
  onEdit: () => void;
  onApply: () => void;
  onCancel: () => void;
  isLive: boolean;
  placeErrors: { city?: string; locality?: string };
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Detected context</h2>
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {isLive ? "live signals" : "demo signals"}
        </span>
      </div>

      {!editing ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Detected label="City" value={ctx.city} />
            <Detected label="Neighborhood" value={ctx.locality ?? "—"} />
            <Detected label="Weather" value={`${ctx.tempC}°C · ${ctx.condition}`} />
            <Detected label="When" value={`${ctx.weekday} ${String(ctx.hour).padStart(2, "0")}:00`} />
            <Detected label="Top merchant" value={ctx.nearbyMerchant.name} />
            <Detected label="Distance" value={`${ctx.nearbyMerchant.distanceM}m`} />
          </div>
          <button
            onClick={onEdit}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
          >
            ✎ Edit place manually
          </button>
          <p className="mt-2 text-[11px] text-muted-foreground">
            If the city or neighborhood looks wrong, fix it here — the AI will regenerate the offer using your correction.
          </p>
        </>
      ) : (
        <div className="mt-4 space-y-3">
          <Field label="City">
            <input
              value={cityDraft}
              onChange={(e) => setCityDraft(e.target.value)}
              maxLength={80}
              aria-invalid={!!placeErrors.city}
              aria-describedby={placeErrors.city ? "city-error" : undefined}
              className={`w-full rounded-md border bg-background px-3 py-2 text-sm ${placeErrors.city ? "border-destructive" : "border-border"}`}
              placeholder="e.g. Stuttgart"
            />
            {placeErrors.city && <p id="city-error" role="alert" className="mt-1 text-[11px] text-destructive">{placeErrors.city}</p>}
          </Field>
          <Field label="Neighborhood (optional)">
            <input
              value={localityDraft}
              onChange={(e) => setLocalityDraft(e.target.value)}
              maxLength={80}
              aria-invalid={!!placeErrors.locality}
              aria-describedby={placeErrors.locality ? "loc-error" : undefined}
              className={`w-full rounded-md border bg-background px-3 py-2 text-sm ${placeErrors.locality ? "border-destructive" : "border-border"}`}
              placeholder="e.g. Mitte"
            />
            {placeErrors.locality && <p id="loc-error" role="alert" className="mt-1 text-[11px] text-destructive">{placeErrors.locality}</p>}
          </Field>
          <div className="flex gap-2">
            <button onClick={onApply} className="flex-1 rounded-lg bg-gradient-brand px-3 py-2 text-sm font-semibold text-brand-foreground">Apply &amp; regenerate</button>
            <button onClick={onCancel} className="rounded-lg border border-border px-3 py-2 text-sm">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Detected({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-sm font-medium">{value}</p>
    </div>
  );
}

function PdfToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-1.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-3.5 w-3.5 accent-[oklch(0.55_0.22_262)]"
      />
      <span>{label}</span>
    </label>
  );
}

const RECENT = [
  { id: 1, headline: "Cold outside? Your cappuccino is waiting.", context: "11°C · Tue 11:47 · density 18%", discount: "−15% · cappuccino", shown: 142, accept: 0.41 },
  { id: 2, headline: "Fresh cinnamon rolls in 4 minutes.", context: "Sunny · Sat 09:12 · density 62%", discount: "−10% · pastry", shown: 88, accept: 0.27 },
  { id: 3, headline: "Rain in 8 min — warm up first?", context: "Rain incoming · Wed 16:30", discount: "−12% · hot drinks", shown: 211, accept: 0.36 },
  { id: 4, headline: "VfB matchday: pre-game espresso, on us.", context: "Local event · Sat 14:00", discount: "−20% · espresso", shown: 96, accept: 0.48 },
];

function KPI({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-2 font-display text-3xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-success">{delta}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: color }} />{label}</div>
  );
}

function BarChart() {
  const hours = [9,10,11,12,13,14,15,16,17,18];
  const wallet = [12,18,32,41,38,22,18,28,34,30];
  const baseline = [8,9,12,16,15,10,9,11,13,12];
  const max = 50;
  return (
    <div className="mt-4 flex h-48 items-end gap-2">
      {hours.map((h, i) => (
        <div key={h} className="flex flex-1 flex-col items-center gap-1">
          <div className="flex w-full items-end justify-center gap-1">
            <div className="w-1/2 rounded-t bg-[oklch(0.78_0.16_75)]" style={{ height: `${(baseline[i]/max)*100}%` }} />
            <div className="w-1/2 rounded-t bg-gradient-brand" style={{ height: `${(wallet[i]/max)*100}%` }} />
          </div>
          <span className="text-[10px] text-muted-foreground">{h}</span>
        </div>
      ))}
    </div>
  );
}

/* === Error summary panel (validation + server-call failures) === */

function failureBadgeCls(source: FailureSource): string {
  switch (source) {
    case "validation":
      return "bg-warning/15 text-[oklch(0.45_0.16_75)]";
    case "geolocation":
      return "bg-brand-soft text-brand";
    case "merchants":
    case "live-context":
      return "bg-secondary text-foreground";
    case "offer-generation":
      return "bg-destructive/15 text-destructive";
  }
}

function ErrorSummaryPanel({
  failures,
  onDismiss,
  onClearAll,
}: {
  failures: Failure[];
  onDismiss: (id: number) => void;
  onClearAll: () => void;
}) {
  if (failures.length === 0) return null;
  return (
    <section
      role="region"
      aria-label="Recent failures"
      className="mt-6 rounded-2xl border border-destructive/30 bg-destructive/5 p-4 shadow-card"
    >
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4">
              <path d="M12 9v4m0 4h.01M10.3 3.86l-8.4 14.5A2 2 0 003.6 21h16.8a2 2 0 001.7-2.64L13.7 3.86a2 2 0 00-3.4 0z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <h2 className="font-display text-sm font-semibold text-destructive">
            Recent issues ({failures.length})
          </h2>
        </div>
        <button
          onClick={onClearAll}
          className="rounded-md border border-border bg-background px-2 py-1 text-[11px]"
        >
          Clear all
        </button>
      </div>
      <ul className="mt-3 space-y-2">
        {failures.map((f) => (
          <li
            key={f.id}
            className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border bg-background p-3 text-xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest ${failureBadgeCls(f.source)}`}
                >
                  {f.source.replace("-", " ")}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {new Date(f.ts).toLocaleTimeString()}
                </span>
              </div>
              <p className="mt-1 break-words text-foreground">{f.message}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              {f.retry && (
                <button
                  onClick={() => f.retry?.()}
                  className="rounded-md bg-gradient-brand px-2.5 py-1 text-[11px] font-semibold text-brand-foreground"
                >
                  Retry
                </button>
              )}
              <button
                onClick={() => onDismiss(f.id)}
                className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px]"
                aria-label="Dismiss this failure"
              >
                Dismiss
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* === Offer history & versioning === */

function diffBetween(a: OfferHistoryEntry, b: OfferHistoryEntry): string[] {
  const diffs: string[] = [];
  if (a.offer.headline !== b.offer.headline) diffs.push("headline");
  if (a.offer.body !== b.offer.body) diffs.push("body");
  if (a.offer.discountPct !== b.offer.discountPct)
    diffs.push(`discount (${a.offer.discountPct}% → ${b.offer.discountPct}%)`);
  if (a.offer.itemName !== b.offer.itemName)
    diffs.push(`item (${a.offer.itemName} → ${b.offer.itemName})`);
  if (a.offer.tone !== b.offer.tone) diffs.push(`tone (${a.offer.tone} → ${b.offer.tone})`);
  if (a.offer.priceAfter !== b.offer.priceAfter)
    diffs.push(`price (€${a.offer.priceAfter.toFixed(2)} → €${b.offer.priceAfter.toFixed(2)})`);
  if (a.merchantName !== b.merchantName)
    diffs.push(`merchant (${a.merchantName} → ${b.merchantName})`);
  if (a.rule.maxDiscountPct !== b.rule.maxDiscountPct)
    diffs.push(`max-discount rule (${a.rule.maxDiscountPct}% → ${b.rule.maxDiscountPct}%)`);
  if (a.rule.goal !== b.rule.goal) diffs.push("goal");
  return diffs;
}

function OfferHistoryPanel({
  history,
  compareIds,
  onToggleCompare,
  onClear,
  onShare,
}: {
  history: OfferHistoryEntry[];
  compareIds: [number?, number?];
  onToggleCompare: (id: number) => void;
  onClear: () => void;
  onShare: (o: GeneratedOffer) => void;
}) {
  const [a, b] = compareIds;
  const left = a ? history.find((h) => h.id === a) : undefined;
  const right = b ? history.find((h) => h.id === b) : undefined;
  const diffs = left && right ? diffBetween(left, right) : [];

  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold">Offer history</h2>
          <p className="text-xs text-muted-foreground">
            Every regeneration is versioned in this session. Pick two to compare.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
            {history.length} {history.length === 1 ? "version" : "versions"}
          </span>
          {history.length > 0 && (
            <button onClick={onClear} className="rounded-md border border-border px-2 py-0.5 text-[11px]">
              Clear
            </button>
          )}
        </div>
      </div>

      {history.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border bg-secondary/40 p-4 text-sm text-muted-foreground">
          No history yet — regenerate an offer to start versioning.
        </p>
      ) : (
        <>
          {/* Comparison panel */}
          {(left || right) && (
            <div className="mt-4 grid gap-3 rounded-xl border border-brand/30 bg-brand-soft/30 p-3 sm:grid-cols-2">
              <CompareColumn entry={left} label="A" />
              <CompareColumn entry={right} label="B" />
              {left && right && (
                <div className="sm:col-span-2">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-brand">Differences</p>
                  {diffs.length === 0 ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Identical offer payloads — only generation timestamps differ.
                    </p>
                  ) : (
                    <ul className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                      {diffs.map((d) => (
                        <li
                          key={d}
                          className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[oklch(0.45_0.16_75)]"
                        >
                          {d}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* History list */}
          <ul className="mt-4 max-h-96 overflow-y-auto divide-y divide-border rounded-lg border border-border">
            {history.map((h, idx) => {
              const selected = h.id === a || h.id === b;
              const slot = h.id === a ? "A" : h.id === b ? "B" : null;
              return (
                <li key={h.id} className={`flex items-start gap-3 p-3 ${selected ? "bg-brand-soft/30" : ""}`}>
                  <div className="flex shrink-0 flex-col items-center gap-1">
                    <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                      v{history.length - idx}
                    </span>
                    {slot && (
                      <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold text-brand-foreground">
                        {slot}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      <span className="mr-1">{h.offer.emoji}</span>
                      {h.offer.headline}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      −{h.offer.discountPct}% on {h.offer.itemName} · {h.merchantName} ·{" "}
                      {new Date(h.ts).toLocaleTimeString()} · {h.source}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      onClick={() => onToggleCompare(h.id)}
                      aria-pressed={selected}
                      className={`rounded-md px-2 py-1 text-[11px] ${
                        selected
                          ? "bg-brand text-brand-foreground"
                          : "border border-border bg-background"
                      }`}
                    >
                      {selected ? `Pinned ${slot}` : "Compare"}
                    </button>
                    <button
                      onClick={() => onShare(h.offer)}
                      className="rounded-md border border-border bg-background px-2 py-1 text-[11px]"
                      aria-label="Share this version"
                    >
                      Share
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function CompareColumn({ entry, label }: { entry?: OfferHistoryEntry; label: "A" | "B" }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="flex items-baseline justify-between">
        <span className="rounded-full bg-brand px-1.5 py-0.5 text-[10px] font-bold text-brand-foreground">
          {label}
        </span>
        {entry && (
          <span className="text-[10px] text-muted-foreground">
            {new Date(entry.ts).toLocaleTimeString()}
          </span>
        )}
      </div>
      {entry ? (
        <div className="mt-2">
          <p className="text-sm font-semibold">
            {entry.offer.emoji} {entry.offer.headline}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">{entry.offer.body}</p>
          <div className="mt-2 flex flex-wrap gap-1 text-[10px]">
            <span className="rounded-full bg-success/15 px-1.5 py-0.5 font-semibold text-success">
              −{entry.offer.discountPct}%
            </span>
            <span className="rounded-full border border-border bg-background px-1.5 py-0.5">
              {entry.offer.itemName}
            </span>
            <span className="rounded-full border border-border bg-background px-1.5 py-0.5">
              {entry.merchantName}
            </span>
            <span className="rounded-full border border-border bg-background px-1.5 py-0.5">
              €{entry.offer.priceAfter.toFixed(2)}
            </span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-muted-foreground">
          Click <b>Compare</b> on a history row to pin it as <b>{label}</b>.
        </p>
      )}
    </div>
  );
}
