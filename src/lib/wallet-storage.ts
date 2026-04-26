import type { GeneratedOffer, NearbyMerchant, CityContext } from "@/lib/context-types";

const WALLET_KEY = "citywallet:wallet:v1";
const HISTORY_KEY = "citywallet:history:v1";
const PRIVACY_KEY = "citywallet:privacyMode:v1";
const CONSENT_KEY = "citywallet:consent:v1";

// ===== Granular consent (location / movement / weather / telemetry) =====
export type ConsentKey = "location" | "movement" | "weather" | "telemetry";
export type ConsentState = Record<ConsentKey, boolean>;

export const DEFAULT_CONSENT: ConsentState = {
  location: true,
  movement: true,
  weather: true,
  telemetry: false,
};

export function getConsent(): ConsentState {
  if (typeof window === "undefined") return DEFAULT_CONSENT;
  try {
    const raw = window.localStorage.getItem(CONSENT_KEY);
    if (!raw) return DEFAULT_CONSENT;
    return { ...DEFAULT_CONSENT, ...JSON.parse(raw) } as ConsentState;
  } catch {
    return DEFAULT_CONSENT;
  }
}

export function setConsent(next: ConsentState) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CONSENT_KEY, JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent("citywallet:storage", { detail: { key: CONSENT_KEY } })
    );
  } catch {
    // ignore
  }
}

export function setConsentKey(k: ConsentKey, v: boolean) {
  setConsent({ ...getConsent(), [k]: v });
}

// ===== Live request status (per consent-gated request) =====
// This is a transient, in-memory snapshot of "what did the latest run do?".
// We persist it in localStorage so the Privacy panel can show a per-toggle
// indicator (running / ran / skipped / failed / fallback) without prop-drilling
// through the offer pipeline.
export type RequestKey = "weather" | "geocoding" | "overpass" | "intent";
export type RequestPhase = "idle" | "running" | "ran" | "skipped" | "failed" | "fallback";
export type RequestStatus = Record<RequestKey, RequestPhase>;

const REQUEST_STATUS_KEY = "citywallet:requestStatus:v1";

export const DEFAULT_REQUEST_STATUS: RequestStatus = {
  weather: "idle",
  geocoding: "idle",
  overpass: "idle",
  intent: "idle",
};

export function getRequestStatus(): RequestStatus {
  if (typeof window === "undefined") return DEFAULT_REQUEST_STATUS;
  try {
    const raw = window.localStorage.getItem(REQUEST_STATUS_KEY);
    if (!raw) return DEFAULT_REQUEST_STATUS;
    return { ...DEFAULT_REQUEST_STATUS, ...JSON.parse(raw) } as RequestStatus;
  } catch {
    return DEFAULT_REQUEST_STATUS;
  }
}

export function setRequestStatus(next: RequestStatus) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REQUEST_STATUS_KEY, JSON.stringify(next));
    window.dispatchEvent(
      new CustomEvent("citywallet:storage", { detail: { key: REQUEST_STATUS_KEY } })
    );
  } catch {
    // ignore
  }
}

export function patchRequestStatus(patch: Partial<RequestStatus>) {
  setRequestStatus({ ...getRequestStatus(), ...patch });
}

export type StoredOffer = {
  id: string;
  offer: GeneratedOffer;
  merchant: { name: string; category: string; distanceM: number };
  city?: string;
  locality?: string;
  condition?: CityContext["condition"];
  tempC?: number;
  generatedAt: number;
  claimedAt?: number;
  token?: string;
};

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new CustomEvent("citywallet:storage", { detail: { key } }));
  } catch {
    // ignore quota errors
  }
}

// ===== Wallet (claimed offers) =====
export function getWallet(): StoredOffer[] {
  return readJson<StoredOffer[]>(WALLET_KEY, []);
}

export function addToWallet(entry: StoredOffer) {
  const list = getWallet();
  // de-duplicate by id
  const next = [{ ...entry, claimedAt: entry.claimedAt ?? Date.now() }, ...list.filter((o) => o.id !== entry.id)].slice(0, 50);
  writeJson(WALLET_KEY, next);
}

export function removeFromWallet(id: string) {
  writeJson(WALLET_KEY, getWallet().filter((o) => o.id !== id));
}

export function clearWallet() {
  writeJson(WALLET_KEY, []);
}

// ===== History (every generated offer) =====
export function getHistory(): StoredOffer[] {
  return readJson<StoredOffer[]>(HISTORY_KEY, []);
}

export function addToHistory(entry: StoredOffer) {
  const list = getHistory();
  // de-duplicate by id, cap at 30
  const next = [entry, ...list.filter((o) => o.id !== entry.id)].slice(0, 30);
  writeJson(HISTORY_KEY, next);
}

export function clearHistory() {
  writeJson(HISTORY_KEY, []);
}

// ===== Privacy mode =====
export function getPrivacyMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PRIVACY_KEY) === "1";
  } catch {
    return false;
  }
}

export function setPrivacyMode(on: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRIVACY_KEY, on ? "1" : "0");
    window.dispatchEvent(new CustomEvent("citywallet:storage", { detail: { key: PRIVACY_KEY } }));
  } catch {
    // ignore
  }
}

// ===== Helper to convert a runtime offer into a StoredOffer =====
export function toStoredOffer(args: {
  id: string;
  offer: GeneratedOffer;
  merchant: NearbyMerchant | { name: string; category: string; distanceM: number };
  context: CityContext | null;
  token?: string;
}): StoredOffer {
  return {
    id: args.id,
    offer: args.offer,
    merchant: {
      name: args.merchant.name,
      category: args.merchant.category,
      distanceM: args.merchant.distanceM,
    },
    city: args.context?.city,
    locality: args.context?.locality,
    condition: args.context?.condition,
    tempC: args.context?.tempC,
    generatedAt: Date.now(),
    token: args.token,
  };
}

// ===== Subscribe to changes (cross-tab + same-tab) =====
export function subscribeStorage(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith("citywallet:")) cb();
  };
  const onCustom = () => cb();
  window.addEventListener("storage", onStorage);
  window.addEventListener("citywallet:storage", onCustom as EventListener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("citywallet:storage", onCustom as EventListener);
  };
}