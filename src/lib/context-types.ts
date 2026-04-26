export type WeatherCondition = "rain" | "cold" | "warm" | "sunny" | "snow";

export interface CityContext {
  city: string;
  locality?: string;
  tempC: number;
  condition: WeatherCondition;
  hour: number; // 0-23
  weekday: string; // Mon, Tue...
  userIntent: "browsing" | "commuting" | "stationary";
  nearbyMerchant: {
    name: string;
    category: string;
    distanceM: number;
    transactionDensity: number; // 0-1, lower = quieter
    inventoryNote?: string;
  };
  localEvent?: string;
}

export interface NearbyMerchant {
  id: string;
  name: string;
  category: string;
  distanceM: number;
  transactionDensity: number;
  inventoryNote?: string;
}

export interface MerchantRule {
  goal: string; // "Fill quiet hours"
  maxDiscountPct: number;
  itemHint?: string;
  toneHint?: "warm" | "playful" | "factual";
}

export interface GeneratedOffer {
  headline: string;
  body: string;
  cta: string;
  discountPct: number;
  itemName: string;
  reason: string; // why now
  tone: "warm" | "playful" | "factual";
  emoji: string;
  validForMinutes: number;
  priceBefore: number;
  priceAfter: number;
}

export const STUTTGART_DEFAULT: CityContext = {
  city: "Stuttgart",
  tempC: 11,
  condition: "cold",
  hour: 12,
  weekday: "Tue",
  userIntent: "browsing",
  nearbyMerchant: {
    name: "Café Müller",
    category: "café",
    distanceM: 80,
    transactionDensity: 0.18,
    inventoryNote: "Fresh batch of cappuccino just brewed",
  },
  localEvent: undefined,
};

export const DEFAULT_MERCHANT_RULE: MerchantRule = {
  goal: "Fill quiet lunch hour",
  maxDiscountPct: 20,
  itemHint: "warm drinks",
  toneHint: "warm",
};