/**
 * Consent-gating tests.
 *
 * Verifies — for each granular consent flag — that:
 *   1. The "why this offer" signal trail (composeSignalsClient) drops the
 *      corresponding chip when the flag is OFF, and
 *   2. The server-side fetchLiveContext handler skips the corresponding
 *      external HTTP request (Open-Meteo, Nominatim, Overpass) when the
 *      flag is OFF, while still returning a usable context.
 *
 * Run with: bun run tests/consent-gating.test.ts
 */
import { composeSignalsClient } from "../src/lib/compose-signals";
import { fetchLiveContext } from "../src/server/live-context";
import type { CityContext, NearbyMerchant } from "../src/lib/context-types";
import { runWithStartContext } from "@tanstack/start-storage-context";

let passed = 0;
let failed = 0;

function ok(name: string) {
  passed += 1;
  console.log(`  \u2713 ${name}`);
}
function bad(name: string, msg: string) {
  failed += 1;
  console.error(`  \u2717 ${name}\n      ${msg}`);
}
function assertEq<T>(actual: T, expected: T, name: string) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) ok(name);
  else bad(name, `expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
}
function assert(cond: unknown, name: string, msg = "assertion failed") {
  if (cond) ok(name);
  else bad(name, msg);
}

const merchant: NearbyMerchant = {
  id: "m1",
  name: "Café Test",
  category: "café",
  distanceM: 80,
  transactionDensity: 0.2,
};
const context: CityContext = {
  city: "Stuttgart",
  tempC: 9,
  condition: "cold",
  hour: 14,
  weekday: "Tue",
  userIntent: "browsing",
  nearbyMerchant: {
    name: merchant.name,
    category: merchant.category,
    distanceM: merchant.distanceM,
    transactionDensity: merchant.transactionDensity,
  },
};

/* ---------------- 1) composeSignalsClient ---------------- */
console.log("\n[composeSignalsClient]");

const allOn = composeSignalsClient({
  merchant,
  context,
  consent: { location: true, movement: true, weather: true, telemetry: false },
});
const kindsAllOn = allOn.map((s) => s.kind).sort();
assertEq(
  kindsAllOn,
  ["density", "distance", "intent", "time", "weather"],
  "all signals present when all consent on"
);
const intentAllOn = allOn.find((s) => s.kind === "intent");
assert(
  intentAllOn?.label.includes("location") &&
    intentAllOn?.label.includes("weather") &&
    intentAllOn?.label.includes("movement"),
  "intent chip lists active inputs (location + weather + movement)",
  `got: ${intentAllOn?.label}`
);

const noWeather = composeSignalsClient({
  merchant,
  context,
  consent: { location: true, movement: true, weather: false, telemetry: false },
});
assert(
  !noWeather.some((s) => s.kind === "weather"),
  "weather signal removed when weather consent OFF"
);
assert(
  !noWeather.find((s) => s.kind === "intent")?.label.includes("weather"),
  "intent chip drops 'weather' when weather consent OFF"
);

const noLocation = composeSignalsClient({
  merchant,
  context,
  consent: { location: false, movement: true, weather: true, telemetry: false },
});
assert(
  !noLocation.some((s) => s.kind === "distance"),
  "distance signal removed when location consent OFF"
);

const noMovement = composeSignalsClient({
  merchant,
  context,
  consent: { location: true, movement: false, weather: true, telemetry: false },
});
assert(
  !noMovement.some((s) => s.kind === "distance"),
  "distance signal removed when movement consent OFF"
);
assert(
  !noMovement.find((s) => s.kind === "intent")?.label.includes("movement"),
  "intent chip drops 'movement' when movement consent OFF"
);

const allOff = composeSignalsClient({
  merchant,
  context,
  consent: { location: false, movement: false, weather: false, telemetry: false },
});
const kindsAllOff = allOff.map((s) => s.kind).sort();
assertEq(
  kindsAllOff,
  ["density", "intent", "time"],
  "only density+time+intent remain when all gated consent OFF"
);
assertEq(
  allOff.find((s) => s.kind === "intent")?.label,
  "No consent — generic prompt",
  "intent chip explicitly says 'No consent' when all gated flags OFF"
);

/* ---------------- 2) fetchLiveContext (server handler) ---------------- */
console.log("\n[fetchLiveContext server handler — fetch interception]");

type Call = { url: string };
const calls: Call[] = [];
const realFetch = globalThis.fetch;

function mockFetch(allow: { weather: boolean; geo: boolean; overpass: boolean }) {
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    calls.push({ url });
    if (url.includes("api.open-meteo.com")) {
      if (!allow.weather) throw new Error("UNEXPECTED weather call");
      return new Response(
        JSON.stringify({
          current: { temperature_2m: 12, weather_code: 1, time: new Date().toISOString() },
          timezone: "Europe/Berlin",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("nominatim.openstreetmap.org")) {
      if (!allow.geo) throw new Error("UNEXPECTED geocoding call");
      return new Response(
        JSON.stringify({ address: { city: "Stuttgart", suburb: "Mitte" } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (url.includes("overpass-api.de")) {
      if (!allow.overpass) throw new Error("UNEXPECTED overpass call");
      return new Response(
        JSON.stringify({
          elements: [
            { id: 1, lat: 48.78, lon: 9.18, tags: { name: "Café Eins", amenity: "cafe" } },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    // Anything else (e.g. Supabase logging) — return a benign 200.
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

function urlsTouched(prefix: string): boolean {
  return calls.some((c) => c.url.includes(prefix));
}

async function runCase(
  name: string,
  consent: { location: boolean; movement: boolean; weather: boolean; telemetry?: boolean },
  expect: {
    weatherCalled: boolean;
    geoCalled: boolean;
    overpassCalled: boolean;
    requestStatus: { weather: string; geocoding: string; overpass: string; intent: string };
  }
) {
  console.log(`\n  case: ${name}`);
  calls.length = 0;
  mockFetch({
    weather: consent.weather,
    geo: consent.location,
    overpass: consent.location,
  });
  // The TanStack server-fn wrapper would issue an HTTP request when invoked
  // from a client context. To test the handler in isolation, we call the
  // private __executeServer entry point inside a Start AsyncLocalStorage
  // context (which the worker runtime would normally provide).
  const exec = (fetchLiveContext as unknown as {
    __executeServer: (args: { data: unknown; method: string }) => Promise<any>;
  }).__executeServer;
  const wrapped = await runWithStartContext(
    {
      request: new Request("http://test"),
      contextAfterGlobalMiddlewares: {},
      executedRequestMiddlewares: new Set(),
    } as any,
    () =>
      exec({
        method: "POST",
        data: {
          lat: 48.7758,
          lon: 9.1829,
          radiusM: 400,
          consent: { telemetry: false, ...consent },
        },
      })
  );
  if (wrapped?.error) throw wrapped.error;
  const res = wrapped?.result ?? wrapped;
  assertEq(urlsTouched("api.open-meteo.com"), expect.weatherCalled, `${name} → Open-Meteo called == ${expect.weatherCalled}`);
  assertEq(urlsTouched("nominatim.openstreetmap.org"), expect.geoCalled, `${name} → Nominatim called == ${expect.geoCalled}`);
  assertEq(urlsTouched("overpass-api.de"), expect.overpassCalled, `${name} → Overpass called == ${expect.overpassCalled}`);
  assertEq(res.requestStatus, expect.requestStatus, `${name} → requestStatus matches`);
  assert(Array.isArray(res.merchants) && res.merchants.length > 0, `${name} → merchants list is non-empty`);
  if (!consent.location) {
    assert(
      res.merchants.every((m: NearbyMerchant) => m.id.startsWith("city-fallback-")),
      `${name} → fallback merchants used when location OFF`
    );
  }
  return res;
}

await runCase(
  "all consent ON",
  { location: true, movement: true, weather: true },
  {
    weatherCalled: true,
    geoCalled: true,
    overpassCalled: true,
    requestStatus: { weather: "ran", geocoding: "ran", overpass: "ran", intent: "ran" },
  }
);

await runCase(
  "weather OFF skips Open-Meteo",
  { location: true, movement: true, weather: false },
  {
    weatherCalled: false,
    geoCalled: true,
    overpassCalled: true,
    requestStatus: { weather: "skipped", geocoding: "ran", overpass: "ran", intent: "ran" },
  }
);

await runCase(
  "location OFF skips geocoding + overpass and uses fallback",
  { location: false, movement: true, weather: true },
  {
    weatherCalled: true,
    geoCalled: false,
    overpassCalled: false,
    requestStatus: { weather: "ran", geocoding: "skipped", overpass: "fallback", intent: "ran" },
  }
);

await runCase(
  "movement OFF still runs network calls but pauses intent",
  { location: true, movement: false, weather: true },
  {
    weatherCalled: true,
    geoCalled: true,
    overpassCalled: true,
    requestStatus: { weather: "ran", geocoding: "ran", overpass: "ran", intent: "skipped" },
  }
);

await runCase(
  "all consent OFF skips everything but still returns a context",
  { location: false, movement: false, weather: false },
  {
    weatherCalled: false,
    geoCalled: false,
    overpassCalled: false,
    requestStatus: { weather: "skipped", geocoding: "skipped", overpass: "fallback", intent: "skipped" },
  }
);

globalThis.fetch = realFetch;

console.log(`\n${failed === 0 ? "OK" : "FAIL"} — ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);