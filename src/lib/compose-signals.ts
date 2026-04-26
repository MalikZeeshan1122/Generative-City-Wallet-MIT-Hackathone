import type { CityContext, NearbyMerchant, WeatherCondition } from "@/lib/context-types";
import type { OfferSignal } from "@/server/offers";
import type { ConsentState } from "@/lib/wallet-storage";

/**
 * Client-safe mirror of the server-side signal trail.
 *
 * We duplicate the lightweight composition logic here so the client can show
 * "why this offer right now" without an extra round-trip. The server still
 * recomputes signals when persisting, so this is presentation-only.
 */
export function composeSignalsClient(args: {
  merchant: NearbyMerchant;
  context: CityContext;
  consent?: Partial<ConsentState>;
}): OfferSignal[] {
  const { merchant, context, consent } = args;
  const allowWeather = consent?.weather ?? true;
  const allowLocation = consent?.location ?? true;
  const allowMovement = consent?.movement ?? true;
  const signals: OfferSignal[] = [];

  if (allowWeather) {
    signals.push({
      kind: "weather",
      label: weatherLabel(context.condition, context.tempC),
      detail: `${context.tempC}°C · ${context.condition}`,
      weight:
        context.condition === "rain" || context.condition === "snow" ? 0.95 :
        context.condition === "cold" ? 0.7 :
        context.condition === "sunny" ? 0.4 : 0.5,
    });
  }

  const timeWeight =
    context.hour >= 14 && context.hour < 16 ? 0.9 :
    context.hour >= 11 && context.hour < 14 ? 0.65 :
    context.hour >= 17 && context.hour < 20 ? 0.6 :
    0.35;
  signals.push({
    kind: "time",
    label: timeLabel(context.hour, context.weekday),
    detail: `${context.weekday} ${String(context.hour).padStart(2, "0")}:00 local`,
    weight: timeWeight,
  });

  const density = merchant.transactionDensity;
  signals.push({
    kind: "density",
    label:
      density < 0.25 ? "Quiet hour at merchant" :
      density < 0.5 ? "Below-normal traffic" :
      density < 0.75 ? "Normal traffic" :
      "Busy — light promo only",
    detail: `Payone density ${(density * 100).toFixed(0)}% of normal`,
    weight: +(1 - density).toFixed(2),
  });

  // Distance signal needs both location consent (to know where you are vs the
  // merchant) AND movement consent (to interpret "right next to you" as a real
  // proximity signal vs. a coincidence).
  if (allowLocation && allowMovement) {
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
  }

  // Final chip: which consent inputs were active for THIS card. This makes
  // the wiring transparent in the UI — judges can flip a switch and watch
  // the chip drop the corresponding label on the next card.
  const activeInputs: string[] = [];
  if (allowLocation) activeInputs.push("location");
  if (allowWeather) activeInputs.push("weather");
  if (allowMovement) activeInputs.push("movement");
  signals.push({
    kind: "intent",
    label:
      activeInputs.length === 0
        ? "No consent — generic prompt"
        : `Inputs: ${activeInputs.join(" + ")}`,
    detail:
      activeInputs.length === 0
        ? "All signals withdrawn — offer is generated from defaults only."
        : `Active consent flags used by the AI prompt: ${activeInputs.join(", ")}.`,
    weight: activeInputs.length / 3,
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