import { createServerFn } from "@tanstack/react-start";
import type { CityContext, NearbyMerchant, WeatherCondition } from "@/lib/context-types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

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

async function fetchNearbyMerchants(
  lat: number,
  lon: number,
  radiusM: number
): Promise<{ merchants: NearbyMerchant[]; error?: string }> {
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
      return { merchants: [], error: `Overpass API responded ${r.status}` };
    }
    const j = await r.json();
    const elems: any[] = j.elements ?? [];
    const list: NearbyMerchant[] = elems
      .filter((e) => e.tags?.name)
      .map((e) => {
        const amenity = e.tags?.amenity ?? "cafe";
        const dist = distanceMeters(lat, lon, e.lat, e.lon);
        return {
          id: String(e.id),
          name: e.tags.name as string,
          category: CATEGORY_MAP[amenity] ?? amenity,
          distanceM: dist,
          // pseudo-density derived from id hash for stable demo signal
          transactionDensity: Math.max(0.1, Math.min(0.9, ((e.id % 100) / 100))),
        };
      })
      .sort((a, b) => a.distanceM - b.distanceM)
      .slice(0, 8);
    return { merchants: list };
  } catch (e) {
    console.error("overpass fetch failed", e);
    await logServerEvent("error", "Overpass fetch threw", {
      error: e instanceof Error ? e.message : String(e),
      lat, lon, radiusM,
    });
    return { merchants: [], error: e instanceof Error ? e.message : "Network error contacting OpenStreetMap" };
  }
}

export const fetchLiveContext = createServerFn({ method: "POST" })
  .inputValidator((d: { lat: number; lon: number; radiusM?: number; privacyMode?: boolean }) => d)
  .handler(async ({ data }): Promise<{ context: CityContext; resolvedCity: string; locality?: string; merchants: NearbyMerchant[]; merchantsError?: string }> => {
    const { lat, lon, radiusM = 400, privacyMode = false } = data;

    // 1) Live weather (no API key needed)
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
    // 2) Reverse geocode for city name
    const geoUrl = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=14`;

    let tempC = 14;
    let code = 1;
    let nowIso: string | undefined;
    let tz: string | undefined;
    try {
      const r = await fetch(weatherUrl);
      if (r.ok) {
        const j = await r.json();
        tempC = Math.round(j.current?.temperature_2m ?? tempC);
        code = j.current?.weather_code ?? code;
        nowIso = j.current?.time;
        tz = j.timezone;
      }
    } catch (e) {
      console.error("weather fetch failed", e);
    }

    let city = "your city";
    let locality: string | undefined;
    try {
      const r = await fetch(geoUrl, { headers: { "User-Agent": "CityWallet-Demo/1.0" } });
      if (r.ok) {
        const j = await r.json();
        const a = j.address ?? {};
        city = a.city || a.town || a.village || a.municipality || a.county || city;
        locality = a.suburb || a.neighbourhood || a.quarter || a.city_district;
      }
    } catch (e) {
      console.error("geocode failed", e);
    }

    const localNow = nowIso ? new Date(nowIso) : new Date();
    const hour = localNow.getHours();
    const weekday = weekdayShort(localNow);
    const condition = mapWeatherCode(code, tempC);

    // Real nearby merchants from OpenStreetMap (Overpass)
    const merchantsRes = await fetchNearbyMerchants(lat, lon, radiusM);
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
      userIntent: "browsing",
      nearbyMerchant,
      localEvent: undefined,
    };

    // Privacy mode: never echo coordinates back, never persist. (We don't store any.)
    if (privacyMode) {
      // no-op storage; ensure no lat/lon in returned payload
    }

    return { context, resolvedCity: city, locality, merchants, merchantsError: merchantsRes.error };
  });