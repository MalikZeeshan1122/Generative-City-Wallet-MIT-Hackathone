import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { CityContext, GeneratedOffer, NearbyMerchant } from "@/lib/context-types";

export type OfferSignal = {
  kind: "weather" | "time" | "density" | "distance" | "event" | "intent";
  label: string;
  detail: string;
  // 0..1 — how strongly this signal contributed to the trigger
  weight: number;
};

function makeToken() {
  // 12-char base32-ish token (URL safe, no ambiguous chars)
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let out = "";
  for (let i = 0; i < 12; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

/** Persist a freshly generated offer + log the "shown" event. */
export const recordOffer = createServerFn({ method: "POST" })
  .inputValidator(
    (d: {
      deviceId?: string;
      merchant: NearbyMerchant | { name: string; category: string; distanceM: number };
      context: Pick<CityContext, "city" | "locality" | "tempC" | "condition"> & {
        nearbyMerchant?: { transactionDensity?: number };
      };
      signals: OfferSignal[];
      offer: GeneratedOffer;
      source?: string;
    }) => d
  )
  .handler(async ({ data }) => {
    const token = makeToken();
    const expiresAt = new Date(Date.now() + (data.offer.validForMinutes ?? 15) * 60_000).toISOString();
    const { data: row, error } = await supabaseAdmin
      .from("offers")
      .insert({
        token,
        device_id: data.deviceId ?? null,
        merchant_name: data.merchant.name,
        merchant_category: data.merchant.category,
        merchant_distance_m: data.merchant.distanceM,
        city: data.context.city,
        locality: data.context.locality ?? null,
        weather_temp_c: data.context.tempC,
        weather_condition: data.context.condition,
        txn_density: data.context.nearbyMerchant?.transactionDensity ?? null,
        signals: data.signals as never,
        offer: data.offer as never,
        source: data.source ?? null,
        status: "shown",
        expires_at: expiresAt,
      })
      .select("id, token")
      .single();

    if (error || !row) {
      console.error("recordOffer failed", error);
      return { id: null, token: null, error: error?.message ?? "insert-failed" };
    }

    await supabaseAdmin.from("offer_events").insert({
      offer_id: row.id,
      event: "shown",
      merchant_name: data.merchant.name,
      city: data.context.city ?? null,
    });

    return { id: row.id, token: row.token, error: null };
  });

/** Mark offer accepted (claimed) by the user. */
export const acceptOffer = createServerFn({ method: "POST" })
  .inputValidator((d: { token: string }) => d)
  .handler(async ({ data }) => {
    const now = new Date().toISOString();
    const { data: row, error } = await supabaseAdmin
      .from("offers")
      .update({ status: "accepted", accepted_at: now })
      .eq("token", data.token)
      .in("status", ["shown", "accepted"])
      .select("id, merchant_name, city")
      .maybeSingle();

    if (error || !row) return { ok: false, error: error?.message ?? "not-found" };

    await supabaseAdmin.from("offer_events").insert({
      offer_id: row.id,
      event: "accepted",
      merchant_name: row.merchant_name,
      city: row.city,
    });
    return { ok: true };
  });

/** Log a dismiss event (lightweight — no offer status flip). */
export const dismissOffer = createServerFn({ method: "POST" })
  .inputValidator((d: { token: string }) => d)
  .handler(async ({ data }) => {
    const { data: row } = await supabaseAdmin
      .from("offers")
      .select("id, merchant_name, city")
      .eq("token", data.token)
      .maybeSingle();
    if (!row) return { ok: false };
    await supabaseAdmin.from("offer_events").insert({
      offer_id: row.id,
      event: "dismissed",
      merchant_name: row.merchant_name,
      city: row.city,
    });
    return { ok: true };
  });

/** Look up an offer by its public redemption token (for /redeem/:token page). */
export const getOfferByToken = createServerFn({ method: "POST" })
  .inputValidator((d: { token: string }) => d)
  .handler(async ({ data }) => {
    const { data: row, error } = await supabaseAdmin
      .from("offers")
      .select(
        "id, token, merchant_name, merchant_category, merchant_distance_m, city, weather_temp_c, weather_condition, signals, offer, status, generated_at, accepted_at, redeemed_at, expires_at"
      )
      .eq("token", data.token)
      .maybeSingle();
    if (error || !row) return { offer: null as null };
    return { offer: row };
  });

/** Merchant validation step: marks the offer redeemed. Returns full offer for receipt. */
export const redeemOffer = createServerFn({ method: "POST" })
  .inputValidator((d: { token: string }) => d)
  .handler(async ({ data }) => {
    const token = (data.token ?? "").trim().toUpperCase();
    if (!token) return { ok: false as const, error: "Token is required." };

    const { data: existing } = await supabaseAdmin
      .from("offers")
      .select("id, status, expires_at, offer, merchant_name, city")
      .eq("token", token)
      .maybeSingle();

    if (!existing) return { ok: false as const, error: "Token not found." };
    if (existing.status === "redeemed") {
      return { ok: false as const, error: "Already redeemed." };
    }
    if (existing.expires_at && new Date(existing.expires_at).getTime() < Date.now()) {
      await supabaseAdmin
        .from("offers")
        .update({ status: "expired" })
        .eq("id", existing.id);
      return { ok: false as const, error: "Offer has expired." };
    }

    const now = new Date().toISOString();
    const { error: updErr } = await supabaseAdmin
      .from("offers")
      .update({ status: "redeemed", redeemed_at: now })
      .eq("id", existing.id);
    if (updErr) return { ok: false as const, error: updErr.message };

    await supabaseAdmin.from("offer_events").insert({
      offer_id: existing.id,
      event: "redeemed",
      merchant_name: existing.merchant_name,
      city: existing.city,
    });

    return {
      ok: true as const,
      offer: existing.offer,
      merchantName: existing.merchant_name,
    };
  });

/** Aggregate stats for the merchant dashboard. */
export const getMerchantStats = createServerFn({ method: "POST" })
  .inputValidator((d: { merchantName?: string; sinceHours?: number }) => d)
  .handler(async ({ data }) => {
    const sinceHours = Math.min(Math.max(data.sinceHours ?? 24, 1), 24 * 30);
    const since = new Date(Date.now() - sinceHours * 3600_000).toISOString();

    let q = supabaseAdmin
      .from("offer_events")
      .select("event, merchant_name, occurred_at, offer_id")
      .gte("occurred_at", since)
      .order("occurred_at", { ascending: false })
      .limit(2000);
    const { data: rawEvents } = await q;
    // Fuzzy match on merchant name so geocoded variants (e.g. "Café Müller"
    // vs "Cafe Mueller") group under the same dashboard merchant.
    const target = data.merchantName ? normalizeMerchantName(data.merchantName) : "";
    const events = target
      ? (rawEvents ?? []).filter(
          (e) => normalizeMerchantName(e.merchant_name as string | null) === target
        )
      : rawEvents ?? [];

    const byHour: Record<string, { shown: number; accepted: number; redeemed: number }> = {};
    let shown = 0;
    let accepted = 0;
    let dismissed = 0;
    let redeemed = 0;
    for (const e of events ?? []) {
      const hour = new Date(e.occurred_at as string).toISOString().slice(0, 13);
      byHour[hour] ??= { shown: 0, accepted: 0, redeemed: 0 };
      if (e.event === "shown") {
        shown += 1;
        byHour[hour].shown += 1;
      } else if (e.event === "accepted") {
        accepted += 1;
        byHour[hour].accepted += 1;
      } else if (e.event === "dismissed") {
        dismissed += 1;
      } else if (e.event === "redeemed") {
        redeemed += 1;
        byHour[hour].redeemed += 1;
      }
    }

    // Revenue uplift = sum(priceAfter) on redeemed offers in window
    let q2 = supabaseAdmin
      .from("offers")
      .select("offer, merchant_name, redeemed_at")
      .eq("status", "redeemed")
      .gte("redeemed_at", since)
      .limit(500);
    const { data: rawRedeemed } = await q2;
    const redeemedOffers = target
      ? (rawRedeemed ?? []).filter(
          (r) => normalizeMerchantName(r.merchant_name as string | null) === target
        )
      : rawRedeemed ?? [];
    const revenue = redeemedOffers.reduce((sum, r) => {
      const o = r.offer as { priceAfter?: number } | null;
      return sum + (o?.priceAfter ?? 0);
    }, 0);

    const series = Object.entries(byHour)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([hour, v]) => ({ hour, ...v }));

    return {
      windowHours: sinceHours,
      shown,
      accepted,
      dismissed,
      redeemed,
      acceptRate: shown ? +(accepted / shown).toFixed(3) : 0,
      redeemRate: accepted ? +(redeemed / accepted).toFixed(3) : 0,
      revenue: +revenue.toFixed(2),
      series,
    };
  });

/**
 * Normalize a merchant name for fuzzy matching. Strips diacritics, common
 * category prefixes ("Café", "Restaurant"), and non-letters so that
 * "Café Müller", "Cafe Mueller" and "café müller!" collapse to one bucket.
 * Returns "" if the input is null/empty so callers can ignore it.
 */
export function normalizeMerchantName(name?: string | null): string {
  if (!name) return "";
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .toLowerCase()
    .replace(/^(cafe|café|caf|restaurant|bar|bistro|kiosk|shop|store)\s+/i, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

/** Recent live activity for the merchant feed. */
export const getRecentActivity = createServerFn({ method: "POST" })
  .inputValidator((d: { merchantName?: string; limit?: number }) => d)
  .handler(async ({ data }) => {
    const limit = Math.min(Math.max(data.limit ?? 12, 1), 50);
    let q = supabaseAdmin
      .from("offer_events")
      .select("event, merchant_name, city, occurred_at, offer_id, offers(token)")
      .order("occurred_at", { ascending: false })
      .limit(limit);
    const { data: rows } = await q;
    let events = (rows ?? []).map((r: any) => ({
      event: r.event as string,
      merchant_name: r.merchant_name as string | null,
      city: r.city as string | null,
      occurred_at: r.occurred_at as string,
      offer_id: r.offer_id as string | null,
      token: (r.offers?.token ?? null) as string | null,
    }));
    // Fuzzy filter: when caller passes a merchantName, include any event whose
    // recorded merchant_name normalizes to the same bucket. This handles
    // geocoded variants like "Café Müller" vs "Cafe Mueller".
    if (data.merchantName) {
      const target = normalizeMerchantName(data.merchantName);
      events = events.filter((e) => normalizeMerchantName(e.merchant_name) === target);
    }
    return { events };
  });