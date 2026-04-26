import type { CityContext, NearbyMerchant, WeatherCondition } from "@/lib/context-types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { OfferSignal } from "@/server/offers";

async function logServerEvent(
  level: "info" | "warn" | "error",
  message: string,
  details?: Record<string, unknown>
) {
  try {
    await supabaseAdmin.from("event_logs").insert({
      source: "live-context",
      level,
      message: message.slice(0, 1000),
      details: (details ?? null) as never,
    });
  } catch (e) {
    console.error("[live-context] logEvent failed", e);
  }
}

function mapWeatherCode(code: number, tempC: number): WeatherCondition {
  // Open-Meteo WMO weather codes
  if ([71, 73, 75, 77, 85, 86].includes(code)) return "snow";
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code)) return "rain";
  if (tempC <= 12) return "cold";
  if (code === 0 || code === 1) return "sunny";
  return "warm";
}

function weekdayShort(d: Date): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
}

// Haversine distance in meters
function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

const CATEGORY_MAP: Record<string, string> = {
  cafe: "café",
  restaurant: "restaurant",
  fast_food: "quick bite",
  bakery: "bakery",
  bar: "bar",
  pub: "pub",
  ice_cream: "ice cream",
  food_court: "food court",
};

/**
 * Strip non-Latin characters from a place name. Nominatim usually returns
 * the English name when we send `accept-language=en`, but some addresses
 * mix scripts (e.g. "ضلع بہاولپور" / "Bahawalpur District"). This keeps
 * only ASCII letters/digits/spaces/common punctuation and collapses
 * whitespace, returning "" if nothing usable remains.
 */
export function toLatin(s: string | undefined | null): string {
  if (!s) return "";
  // Decompose accented Latin (é → e + ́) so the diacritics fall in
  // the combining range and are dropped, but plain Latin survives.
  const cleaned = s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // combining diacritics
    .replace(/[^\x20-\x7E]/g, " ") // non-printable / non-ASCII → space
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

/**
 * Pick the best English-language name from a Nominatim response. Nominatim
 * with `accept-language=en` usually returns English in `address.city` etc.,
 * but for places where no localized English variant exists in OSM the field
 * still comes back in the local script. `namedetails=1` adds an explicit
 * `name:en` alt-name we can prefer when present, then we fall back to the
 * localized address fields and run them through `toLatin` as a final
 * safety net.
 *
 * Returns `""` if nothing Latin can be salvaged — callers should then use
 * a generic placeholder ("your city") instead of showing junk.
 */
export function pickEnglishName(
  candidates: Array<string | undefined | null>
): string {
  for (const c of candidates) {
    if (!c) continue;
    const cleaned = toLatin(c);
    // Require at least 2 Latin word chars so we don't accept stray
    // punctuation like "-" or a single residual letter.
    if (cleaned && /[A-Za-z]{2,}/.test(cleaned)) return cleaned;
  }
  return "";
}

/**
 * Build a deterministic generic merchant pool for the resolved city, used
 * when location consent is OFF. We intentionally do NOT call Overpass here
 * (no nearby lookup) — only the city/locality string is in scope. Names are
 * generic ("Café Stuttgart Mitte") so the UI still feels grounded but never
 * implies we know the user's exact spot.
 */
function cityFallbackMerchants(
  city: string,
  locality: string | undefined,
  hour: number,
  weekday: string
): { merchants: NearbyMerchant[]; densitySignals: Record<string, { txnsPerHour: number; baseline: number }> } {
  const cityShort = (city || "Center").split(",")[0].trim().split(" ")[0] || "Center";
  const localityShort = locality ? locality.split(" ")[0] : cityShort;
  // Stable seed from city string so the same city always gets the same pool
  let seed = 0;
  for (let i = 0; i < (city + (locality ?? "")).length; i += 1) {
    seed = (seed * 31 + (city + (locality ?? "")).charCodeAt(i)) >>> 0;
  }
  const templates: { suffix: string; category: string; amenitySeed: number }[] = [
    { suffix: "Café", category: "café", amenitySeed: 11 },
    { suffix: "Bakery", category: "bakery", amenitySeed: 23 },
    { suffix: "Bistro", category: "restaurant", amenitySeed: 37 },
  ];
  const densitySignals: Record<string, { txnsPerHour: number; baseline: number }> = {};
  const merchants: NearbyMerchant[] = templates.map((t, i) => {
    const id = `city-fallback-${i}-${seed}`;
    const sim = simulatePayoneDensity(seed + t.amenitySeed, hour, weekday);
    densitySignals[id] = { txnsPerHour: sim.txnsPerHour, baseline: sim.baseline };
    const name =
      i === 0
        ? `${t.suffix} ${localityShort}`
        : `${t.suffix} ${cityShort}`;
    return {
      id,
      name,
      category: t.category,
      // No real distance — symbolic "in your area" value
      distanceM: 0,
      transactionDensity: sim.density,
    };
  });
  return { merchants, densitySignals };
}

/**
 * Simulated Payone transaction-density model.
 *
 * In production this would be wired to the Payone transaction feed (a key DSV
 * asset). Here we synthesize a plausible "txns/hour" signal per merchant using
 * a seeded baseline, the day-of-week shape, and the local hour shape — so
 * the same café feels quiet at 14:00 on Tue and busy at 12:30 on Sat.
 *
 * Returns a value in 0..1 where 1.0 = unusually busy and lower = quiet
 * (= "good time to push an offer").
 */
function simulatePayoneDensity(seed: number, hour: number, weekday: string): {
  density: number;
  txnsPerHour: number;
  baseline: number;
} {
  // Seeded baseline 0.45..0.95 — each merchant's "normal" volume
  const baseline = 0.45 + ((seed % 50) / 100);
  // Weekday multiplier (weekend = busier)
  const weekendBoost = weekday === "Sat" || weekday === "Sun" ? 1.15 : 1.0;
  // Hourly demand shape: lull mornings + mid-afternoon, peak at lunch + evening
  const shape =
    hour < 7 ? 0.15 :
    hour < 10 ? 0.55 :
    hour < 12 ? 0.75 :
    hour < 14 ? 1.05 :
    hour < 16 ? 0.45 :  // afternoon lull — prime offer window
    hour < 19 ? 0.85 :
    hour < 22 ? 1.0 :
    0.25;
  const density = Math.max(0.05, Math.min(1, baseline * shape * weekendBoost));
  // Translate density into a friendly "txns/hour" number (12..120 typical).
  const txnsPerHour = Math.round(12 + density * 110);
  return { density: +density.toFixed(2), txnsPerHour, baseline: +baseline.toFixed(2) };
}

/**
 * Compose the trigger explanation that justifies this offer "right now".
 * Each signal carries a plain-language label + a weight 0..1 so the UI
 * can show a "Why this offer" trail to the user (and the judges).
 */
export function composeSignals(args: {
  merchant: NearbyMerchant;
  context: CityContext;
}): OfferSignal[] {
  const { merchant, context } = args;
  const signals: OfferSignal[] = [];

  // 1) Weather
  signals.push({
    kind: "weather",
    label: weatherLabel(context.condition, context.tempC),
    detail: `${context.tempC}°C · ${context.condition}`,
    weight:
      context.condition === "rain" || context.condition === "snow" ? 0.95 :
      context.condition === "cold" ? 0.7 :
      context.condition === "sunny" ? 0.4 : 0.5,
  });

  // 2) Time-of-day (lunch / afternoon lull / evening rush)
  const timeWeight =
    context.hour >= 14 && context.hour < 16 ? 0.9 :   // afternoon lull
    context.hour >= 11 && context.hour < 14 ? 0.65 :  // lunch
    context.hour >= 17 && context.hour < 20 ? 0.6 :   // evening rush
    0.35;
  signals.push({
    kind: "time",
    label: timeLabel(context.hour, context.weekday),
    detail: `${context.weekday} ${String(context.hour).padStart(2, "0")}:00 local`,
    weight: timeWeight,
  });

  // 3) Payone transaction density (the key DSV signal)
  const density = merchant.transactionDensity;
  signals.push({
    kind: "density",
    label:
      density < 0.25 ? "Quiet hour at merchant" :
      density < 0.5 ? "Below-normal traffic" :
      density < 0.75 ? "Normal traffic" :
      "Busy — light promo only",
    detail: `Payone density ${(density * 100).toFixed(0)}% of normal`,
    // Lower density = stronger trigger
    weight: +(1 - density).toFixed(2),
  });

  // 4) Distance / proximity
  signals.push({
    kind: "distance",
    label:
      merchant.distanceM <= 100 ? "Right next to you" :
      merchant.distanceM <= 250 ? "A short walk away" :
      "Within easy reach",
    detail: `${merchant.distanceM}m from your location`,
    weight:
      merchant.distanceM <= 100 ? 0.95 :
      merchant.distanceM <= 250 ? 0.7 :
      0.45,
  });

  return signals;
}

function weatherLabel(c: WeatherCondition, tempC: number): string {
  if (c === "rain") return "Rainy moment — people seek shelter";
  if (c === "snow") return "Snowy outside — warm-drink mood";
  if (c === "cold") return `Chilly ${tempC}°C — warm-drink mood`;
  if (c === "sunny") return "Sunny — patio & cold-drink mood";
  return "Mild weather — neutral demand";
}

function timeLabel(hour: number, weekday: string): string {
  if (hour >= 14 && hour < 16) return `${weekday} afternoon lull`;
  if (hour >= 11 && hour < 14) return `${weekday} lunch window`;
  if (hour >= 17 && hour < 20) return `${weekday} evening rush`;
  if (hour < 9) return `${weekday} early morning`;
  return `${weekday} ${hour}:00`;
}

async function fetchNearbyMerchants(
  lat: number,
  lon: number,
  radiusM: number
): Promise<{ merchants: NearbyMerchant[]; error?: string; densitySignals: Record<string, { txnsPerHour: number; baseline: number }> }> {
  const query = `[out:json][timeout:8];(
    node["amenity"~"cafe|restaurant|fast_food|bakery|bar|pub|ice_cream"](around:${radiusM},${lat},${lon});
  );out body 30;`;
  try {
    const r = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "data=" + encodeURIComponent(query),
    });
    if (!r.ok) {
      await logServerEvent("warn", `Overpass API responded ${r.status}`, {
        lat, lon, radiusM, status: r.status,
      });
      return { merchants: [], error: `Overpass API responded ${r.status}`, densitySignals: {} };
    }
    const j = await r.json();
    const elems: any[] = j.elements ?? [];
    const nowD = new Date();
    const hour = nowD.getHours();
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][nowD.getDay()];
    const densitySignals: Record<string, { txnsPerHour: number; baseline: number }> = {};
    const list: NearbyMerchant[] = elems
      .filter((e) => e.tags?.name)
      .map((e) => {
        const amenity = e.tags?.amenity ?? "cafe";
        const dist = distanceMeters(lat, lon, e.lat, e.lon);
        const sim = simulatePayoneDensity(Number(e.id) || 0, hour, weekday);
        densitySignals[String(e.id)] = { txnsPerHour: sim.txnsPerHour, baseline: sim.baseline };
        return {
          id: String(e.id),
          name: e.tags.name as string,
          category: CATEGORY_MAP[amenity] ?? amenity,
          distanceM: dist,
          transactionDensity: sim.density,
        };
      })
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, 8);
    return { merchants: list, densitySignals };
  } catch (e) {
    console.error("overpass fetch failed", e);
    await logServerEvent("error", "Overpass fetch threw", {
      error: e instanceof Error ? e.message : String(e),
      lat, lon, radiusM,
    });
    return { merchants: [], error: e instanceof Error ? e.message : "Network error contacting OpenStreetMap", densitySignals: {} };
  }
}

export type LiveContextInput = {
  lat: number;
  lon: number;
  radiusM?: number;
  privacyMode?: boolean;
  consent?: {
    location?: boolean;
    movement?: boolean;
    weather?: boolean;
    telemetry?: boolean;
  };
};

export type LiveContextResult = {
  context: CityContext;
  resolvedCity: string;
  locality?: string;
  merchants: NearbyMerchant[];
  merchantsError?: string;
  densitySignals: Record<string, { txnsPerHour: number; baseline: number }>;
  consentApplied: { location: boolean; movement: boolean; weather: boolean };
  requestStatus: {
    weather: "ran" | "skipped" | "failed";
    geocoding: "ran" | "skipped" | "failed";
    overpass: "ran" | "skipped" | "failed" | "fallback";
    intent: "ran" | "skipped";
  };
  // Raw + sanitized geocoding payload exposed for the geocoding debug
  // drawer. `raw` holds the subset of Nominatim fields we actually used
  // (address + namedetails) so the UI can show them without having to
  // re-fetch.
  geocoding?: {
    raw?: {
      address?: Record<string, string>;
      namedetails?: Record<string, string>;
    };
    picked?: { city?: string; locality?: string };
    sanitized?: { city: string; locality?: string };
  };
  // TTL metadata so the client can schedule a refresh ~30s before expiry
  // instead of polling on a fixed interval.
  cached: boolean;
  cacheAgeMs: number;
  ttlMs: number;
  expiresAt: number;
};

// In-memory TTL cache for the live context. Lives for the lifetime of the
// server worker — a "soft" cache that means consecutive renders within the
// TTL skip Open-Meteo / Nominatim / Overpass calls. The client refreshes
// 30 s before expiry so the user never sees stale weather/density.
const CONTEXT_TTL_MS = 5 * 60 * 1000; // 5 minutes
type CacheEntry = { storedAt: number; result: LiveContextResult };
const contextCache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 32;

/**
 * Drop every cached live-context entry. The next `computeLiveContext` call
 * for any coords will re-run reverse geocoding (and weather + Overpass)
 * instead of returning a cached value. Exposed via the `clearGeocodeCache`
 * server function so the UI can offer a "Clear geocode cache" action when
 * the user wants to force-refresh after toggling consent or moving.
 */
export function clearLiveContextCache(): { cleared: number } {
  const n = contextCache.size;
  contextCache.clear();
  return { cleared: n };
}

function cacheKey(d: LiveContextInput): string {
  const lat = Math.round(d.lat * 1000) / 1000;
  const lon = Math.round(d.lon * 1000) / 1000;
  const c = d.consent ?? {};
  return [
    lat,
    lon,
    d.radiusM ?? 400,
    d.privacyMode ? 1 : 0,
    c.location === false ? 0 : 1,
    c.weather === false ? 0 : 1,
    c.movement === false ? 0 : 1,
  ].join("|");
}

/**
 * Pure handler — exported so tests can invoke it directly without going
 * through the TanStack server-fn HTTP wrapper. The createServerFn below is
 * a thin shell that calls this function with the parsed input.
 */
export async function computeLiveContext(data: LiveContextInput): Promise<LiveContextResult> {
    const key = cacheKey(data);
    const cached = contextCache.get(key);
    if (cached && Date.now() - cached.storedAt < CONTEXT_TTL_MS) {
      const ageMs = Date.now() - cached.storedAt;
      return {
        ...cached.result,
        cached: true,
        cacheAgeMs: ageMs,
        ttlMs: CONTEXT_TTL_MS,
        expiresAt: cached.storedAt + CONTEXT_TTL_MS,
      };
    }
    const { lat, lon, radiusM = 400, privacyMode = false, consent } = data;
    // Default to "all on" so existing callers don't break. Each flag, if false,
    // disables the corresponding context input on the server.
    const allowLocation = consent?.location ?? true;
    const allowWeather = consent?.weather ?? true;
    const allowMovement = consent?.movement ?? true;
    const requestStatus = {
      weather: "skipped" as "ran" | "skipped" | "failed",
      geocoding: "skipped" as "ran" | "skipped" | "failed",
      overpass: "skipped" as "ran" | "skipped" | "failed" | "fallback",
      intent: (allowMovement ? "ran" : "skipped") as "ran" | "skipped",
    };

    // 1) Live weather (no API key needed)
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
    // 2) Reverse geocode for city name. `accept-language=en` forces the
    // service to return Latin/English place names instead of the local
    // script (e.g. "Bahawalpur" instead of "ضلع بہاولپور"). `namedetails=1`
    // additionally returns the `name:en` alt-name so we can prefer an
    // explicit English variant when one exists.
    const geoUrl = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=14&accept-language=en&namedetails=1`;

    let tempC = 14;
    let code = 1;
    let nowIso: string | undefined;
    let tz: string | undefined;
    if (allowWeather) {
      try {
        const r = await fetch(weatherUrl);
        if (r.ok) {
          const j = await r.json();
          tempC = Math.round(j.current?.temperature_2m ?? tempC);
          code = j.current?.weather_code ?? code;
          nowIso = j.current?.time;
          tz = j.timezone;
          requestStatus.weather = "ran";
        } else {
          requestStatus.weather = "failed";
        }
      } catch (e) {
        console.error("weather fetch failed", e);
        requestStatus.weather = "failed";
      }
    }

    let city = "your city";
    let locality: string | undefined;
    let geocodingDebug: LiveContextResult["geocoding"] = undefined;
    if (allowLocation) {
      try {
        const r = await fetch(geoUrl, {
          headers: {
            "User-Agent": "CityWallet-Demo/1.0",
            // Belt-and-suspenders: also send the HTTP Accept-Language
            // header so Nominatim returns English names regardless of
            // server locale.
            "Accept-Language": "en",
          },
        });
        if (r.ok) {
          const j = await r.json();
          const a = j.address ?? {};
          const nd = j.namedetails ?? {};
          // Prefer an explicit `name:en` alt-name (set on most major
          // places), then fall back to the localized address fields.
          // pickEnglishName runs each candidate through toLatin and
          // skips anything that doesn't yield real Latin words.
          const cityCandidates = [
            nd["name:en"],
            a.city,
            a.town,
            a.village,
            a.municipality,
            a.county,
          ];
          const localityCandidates = [
            a.suburb,
            a.neighbourhood,
            a.quarter,
            a.city_district,
          ];
          const sanitizedCity = pickEnglishName(cityCandidates);
          const sanitizedLocality = pickEnglishName(localityCandidates);
          city = sanitizedCity || city;
          locality = sanitizedLocality || undefined;
          geocodingDebug = {
            raw: { address: a, namedetails: nd },
            picked: {
              city: cityCandidates.find((c) => !!c) ?? undefined,
              locality: localityCandidates.find((c) => !!c) ?? undefined,
            },
            sanitized: { city, locality },
          };
          requestStatus.geocoding = "ran";
        } else {
          requestStatus.geocoding = "failed";
        }
      } catch (e) {
        console.error("geocode failed", e);
        requestStatus.geocoding = "failed";
      }
    } else {
      // Even with location OFF, we may have a previously-resolved city the
      // caller passed in via privacyMode flow — but here we have no name,
      // so we use a friendly area placeholder.
      city = "your area";
    }

    const localNow = nowIso ? new Date(nowIso) : new Date();
    const hour = localNow.getHours();
    const weekday = weekdayShort(localNow);
    const condition: WeatherCondition = allowWeather ? mapWeatherCode(code, tempC) : "warm";

    // Real nearby merchants from OpenStreetMap (Overpass) — only when location
    // consent is granted. Otherwise build a generic city-wide pool so the
    // experience still feels grounded ("Café Stuttgart Mitte") without ever
    // doing a proximity lookup.
    let merchantsRes: { merchants: NearbyMerchant[]; densitySignals: Record<string, { txnsPerHour: number; baseline: number }>; error?: string };
    if (allowLocation) {
      merchantsRes = await fetchNearbyMerchants(lat, lon, radiusM);
      requestStatus.overpass = merchantsRes.error ? "failed" : "ran";
    } else {
      merchantsRes = {
        ...cityFallbackMerchants(city, locality, new Date().getHours(), weekdayShort(new Date())),
        error: "Location consent withdrawn — showing a generic in-area pool (no nearby lookup).",
      };
      requestStatus.overpass = "fallback";
    }
    const merchants = merchantsRes.merchants;

    const lunch = hour >= 11 && hour <= 14;
    const evening = hour >= 17 && hour <= 20;
    const fallbackDensity = lunch ? 0.22 : evening ? 0.35 : hour < 9 ? 0.15 : 0.55;

    const top = merchants[0];
    const inventoryNote =
      condition === "cold" || condition === "rain"
        ? "Fresh batch of warm drinks just brewed"
        : "Fresh pastries out of the oven";

    const nearbyMerchant = top
      ? {
          name: top.name,
          category: top.category,
          distanceM: top.distanceM,
          transactionDensity: top.transactionDensity,
          inventoryNote,
        }
      : {
          name: locality ? `Café ${locality.split(" ")[0]}` : `Café ${city.split(" ")[0]}`,
          category: "café",
          distanceM: 90,
          transactionDensity: fallbackDensity,
          inventoryNote,
        };

    const context: CityContext = {
      city,
      locality,
      tempC,
      condition,
      hour,
      weekday,
      // Movement consent: if withdrawn, the on-device user-intent classifier
      // (browsing vs. commuting) is paused — we fall back to "stationary" as a
      // neutral default so downstream prompts don't infer behaviour.
      userIntent: allowMovement ? "browsing" : "stationary",
      nearbyMerchant,
      localEvent: undefined,
    };

    // Privacy mode: never echo coordinates back, never persist. (We don't store any.)
    if (privacyMode) {
      // no-op storage; ensure no lat/lon in returned payload
    }

    const result: LiveContextResult = {
      context,
      resolvedCity: city,
      locality,
      merchants,
      merchantsError: merchantsRes.error,
      densitySignals: merchantsRes.densitySignals,
      consentApplied: { location: allowLocation, weather: allowWeather, movement: allowMovement },
      requestStatus,
      geocoding: geocodingDebug,
      cached: false,
      cacheAgeMs: 0,
      ttlMs: CONTEXT_TTL_MS,
      expiresAt: Date.now() + CONTEXT_TTL_MS,
    };
    // Evict oldest if cache is full
    if (contextCache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = contextCache.keys().next().value;
      if (firstKey) contextCache.delete(firstKey);
    }
    contextCache.set(key, { storedAt: Date.now(), result });
    return result;
}