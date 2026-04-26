import { createServerFn } from "@tanstack/react-start";
import type { CityContext, MerchantRule, GeneratedOffer } from "@/lib/context-types";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

async function logServerEvent(
  level: "info" | "warn" | "error",
  message: string,
  details?: Record<string, unknown>
) {
  try {
    await supabaseAdmin.from("event_logs").insert({
      source: "offer-generation",
      level,
      message: message.slice(0, 1000),
      details: (details ?? null) as never,
    });
  } catch (e) {
    console.error("[offer-generation] logEvent failed", e);
  }
}

const FALLBACK = (ctx: CityContext, rule: MerchantRule): GeneratedOffer => {
  const discount = Math.min(rule.maxDiscountPct, 15);
  const before = 4.5;
  return {
    headline: "Cold outside? Your cappuccino is waiting.",
    body: `${ctx.nearbyMerchant.name} just brewed a fresh batch. ${ctx.nearbyMerchant.distanceM}m away.`,
    cta: "Claim in-store",
    discountPct: discount,
    itemName: "Cappuccino",
    reason: `It's ${ctx.tempC}°C, ${ctx.weekday} ${ctx.hour}:00, and the café is unusually quiet.`,
    tone: "warm",
    emoji: "☕",
    validForMinutes: 15,
    priceBefore: before,
    priceAfter: +(before * (1 - discount / 100)).toFixed(2),
  };
};

export const generateOffer = createServerFn({ method: "POST" })
  .inputValidator((d: { context: CityContext; rule: MerchantRule }) => d)
  .handler(async ({ data }) => {
    const { context, rule } = data;
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) {
      await logServerEvent("warn", "Falling back: LOVABLE_API_KEY missing", {
        city: context.city,
        merchant: context.nearbyMerchant?.name,
      });
      return { offer: FALLBACK(context, rule), source: "fallback-no-key" as const };
    }

    const system = `You are the Generative Offer Engine inside a privacy-first city wallet for German savings-bank merchants.
The merchant only sets goals and guardrails; YOU write the offer.
Constraints:
- Tone must match: ${rule.toneHint ?? "warm"}.
- Discount must be an integer percentage between 5 and ${rule.maxDiscountPct}.
- Headline must be understandable in under 3 seconds. Max 7 words.
- Body max 18 words, references the actual context (weather, time, distance) — never invented facts.
- "reason" explains WHY this offer is being shown right now (one sentence, max 20 words).
- Output JSON only via the tool. Currency EUR.`;

    const user = `CONTEXT:
- City: ${context.city}
- Weather: ${context.tempC}°C, ${context.condition}
- Time: ${context.weekday} ${context.hour}:00
- User signal: ${context.userIntent}
- Nearby merchant: ${context.nearbyMerchant.name} (${context.nearbyMerchant.category}), ${context.nearbyMerchant.distanceM}m away
- Transaction density right now: ${(context.nearbyMerchant.transactionDensity * 100).toFixed(0)}% of normal
- Inventory note: ${context.nearbyMerchant.inventoryNote ?? "n/a"}
- Local event: ${context.localEvent ?? "none"}

MERCHANT RULE:
- Goal: ${rule.goal}
- Max discount: ${rule.maxDiscountPct}%
- Item hint: ${rule.itemHint ?? "any"}

Generate the perfect offer for this exact moment.`;

    try {
      // Bound the AI call so a slow gateway never causes the worker to 504
      // (the platform kills us at ~30s; we'd rather show the fallback offer
      // and surface "source: timeout" than spin a request the user sees fail).
      const ctrl = new AbortController();
      const timeoutMs = 10_000;
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res: Response;
      try {
        res = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: "google/gemini-2.5-flash",
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          tools: [
            {
              type: "function",
              function: {
                name: "emit_offer",
                description: "Emit the generated, context-aware offer.",
                parameters: {
                  type: "object",
                  properties: {
                    headline: { type: "string", maxLength: 60 },
                    body: { type: "string", maxLength: 160 },
                    cta: { type: "string", maxLength: 20 },
                    discountPct: { type: "number" },
                    itemName: { type: "string" },
                    reason: { type: "string" },
                    tone: { type: "string", enum: ["warm", "playful", "factual"] },
                    emoji: { type: "string" },
                    validForMinutes: { type: "number" },
                    priceBefore: { type: "number" },
                    priceAfter: { type: "number" },
                  },
                  required: [
                    "headline","body","cta","discountPct","itemName",
                    "reason","tone","emoji","validForMinutes","priceBefore","priceAfter",
                  ],
                  additionalProperties: false,
                },
              },
            },
          ],
          tool_choice: { type: "function", function: { name: "emit_offer" } },
        }),
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        await logServerEvent("error", `AI gateway responded ${res.status}`, {
          status: res.status,
          bodyPreview: body.slice(0, 500),
          city: context.city,
        });
        if (res.status === 429) return { offer: FALLBACK(context, rule), source: "rate-limited" as const };
        if (res.status === 402) return { offer: FALLBACK(context, rule), source: "credits" as const };
        return { offer: FALLBACK(context, rule), source: "ai-error" as const };
      }
      const json = await res.json();
      const args = json.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
      if (!args) {
        await logServerEvent("warn", "AI returned no tool call — using fallback", {
          city: context.city,
        });
        return { offer: FALLBACK(context, rule), source: "no-tool-call" as const };
      }
      const parsed = JSON.parse(args) as GeneratedOffer;
      // Clamp discount to merchant guardrails
      parsed.discountPct = Math.max(5, Math.min(rule.maxDiscountPct, Math.round(parsed.discountPct)));
      parsed.priceAfter = +(parsed.priceBefore * (1 - parsed.discountPct / 100)).toFixed(2);
      return { offer: parsed, source: "ai" as const };
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") {
        await logServerEvent("warn", `AI gateway timed out after ${10_000}ms — using fallback`, {
          city: context.city,
          merchant: context.nearbyMerchant?.name,
        });
        return { offer: FALLBACK(context, rule), source: "timeout" as const };
      }
      console.error("generateOffer error", e);
      await logServerEvent("error", "generateOffer threw", {
        error: e instanceof Error ? e.message : String(e),
        city: context.city,
      });
      return { offer: FALLBACK(context, rule), source: "exception" as const };
    }
  });