import { createServerFn } from "@tanstack/react-start";
import type { CityContext, WeatherCondition } from "@/lib/context-types";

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

export const fetchLiveContext = createServerFn({ method: "POST" })
  .inputValidator((d: { lat: number; lon: number }) => d)
  .handler(async ({ data }): Promise<{ context: CityContext; resolvedCity: string; locality?: string }> => {
    const { lat, lon } = data;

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

    // Synthesize a plausible nearby merchant + density signal from time of day
    const lunch = hour >= 11 && hour <= 14;
    const evening = hour >= 17 && hour <= 20;
    const density = lunch ? 0.22 : evening ? 0.35 : hour < 9 ? 0.15 : 0.55;
    const merchantName = locality ? `Café ${locality.split(" ")[0]}` : `Café ${city.split(" ")[0]}`;

    const context: CityContext = {
      city,
      tempC,
      condition,
      hour,
      weekday,
      userIntent: "browsing",
      nearbyMerchant: {
        name: merchantName,
        category: "café",
        distanceM: 90,
        transactionDensity: density,
        inventoryNote: condition === "cold" || condition === "rain" ? "Fresh batch of warm drinks just brewed" : "Fresh pastries out of the oven",
      },
      localEvent: undefined,
    };

    return { context, resolvedCity: city, locality };
  });