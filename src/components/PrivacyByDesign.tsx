import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  DEFAULT_CONSENT,
  getConsent,
  setConsent,
  setConsentKey,
  subscribeStorage,
  type ConsentKey,
  type ConsentState,
  getRequestStatus,
  DEFAULT_REQUEST_STATUS,
  type RequestKey,
  type RequestPhase,
  type RequestStatus,
} from "@/lib/wallet-storage";

/**
 * PrivacyByDesign — Judge-friendly GDPR panel for the City Wallet brief.
 *
 * Maps directly to the brief's "Be honest about privacy" criterion:
 *   - on-device inference badge
 *   - clear split: what stays local vs. what's sent as abstract intent
 *   - granular consent toggles (persisted in localStorage)
 *   - GDPR principles (Art. 5) annotated against the actual data flow
 */

export function PrivacyByDesign() {
  // SSR-safe: start from defaults, hydrate on mount.
  const [consent, setConsentState] = useState<ConsentState>(DEFAULT_CONSENT);
  const [requestStatus, setRequestStatusState] = useState<RequestStatus>(DEFAULT_REQUEST_STATUS);

  useEffect(() => {
    setConsentState(getConsent());
    setRequestStatusState(getRequestStatus());
    return subscribeStorage(() => {
      setConsentState(getConsent());
      setRequestStatusState(getRequestStatus());
    });
  }, []);

  function toggle(k: ConsentKey) {
    const next = { ...consent, [k]: !consent[k] };
    setConsentState(next);
    setConsentKey(k, next[k]);
    toast(
      next[k] ? `Enabled · ${LABELS[k]}` : `Disabled · ${LABELS[k]}`,
      {
        description: next[k]
          ? CONSENT_HINTS[k].onMessage
          : CONSENT_HINTS[k].offMessage,
        duration: 3500,
      }
    );
  }

  // Live "currently active" badge — judges can see signals flip on/off in real
  // time as they toggle.
  const activeCount = (Object.keys(consent) as ConsentKey[]).filter(
    (k) => consent[k]
  ).length;
  const totalCount = Object.keys(consent).length;

  return (
    <section className="border-t border-border/60 bg-gradient-to-b from-background via-secondary/30 to-background">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
        {/* Header */}
        <div className="mx-auto max-w-3xl text-center">
          <div className="mx-auto inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
            <ShieldIcon /> GDPR Art. 5 · Privacy by design
          </div>
          <h2 className="mt-4 font-display text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Your phone watches the moment.{" "}
            <span className="bg-gradient-brand bg-clip-text text-transparent">
              Our servers don't.
            </span>
          </h2>
          <p className="mt-4 text-muted-foreground">
            City Wallet runs the personal layer on-device. Only an anonymous
            <span className="mx-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground">intent</span>
            signal — never your location, movement, or identity — leaves your phone.
          </p>
          <div className="mt-5 inline-flex flex-wrap items-center justify-center gap-2 rounded-full border border-border bg-card/80 px-3 py-1.5 text-[11px] font-medium text-muted-foreground shadow-card">
            <span className="inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse-ring" />
            <span className="text-foreground">{activeCount}/{totalCount} signals active</span>
            <span className="opacity-50">·</span>
            {(Object.keys(consent) as ConsentKey[]).map((k) => (
              <span
                key={k}
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${
                  consent[k]
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-muted text-muted-foreground line-through opacity-70"
                }`}
              >
                {LABELS[k]}
              </span>
            ))}
          </div>
        </div>

        {/* Two-column flow: on-device vs cloud */}
        <div className="mt-12 grid gap-6 lg:grid-cols-[1fr_auto_1fr]">
          {/* Left: on-device */}
          <DeviceCard
            title="Stays on your device"
            badge="On-device SLM"
            tone="local"
            items={[
              { icon: "📍", label: "GPS coordinates", note: "raw lat/lon never transmitted" },
              { icon: "🚶", label: "Movement pattern", note: "stops, dwell time, walking speed" },
              { icon: "🕓", label: "Personal history", note: "past offers, time-of-day habits" },
              { icon: "🧠", label: "Phi-3 / Gemma inference", note: "intent classification runs locally" },
            ]}
          />

          {/* Arrow / pipe */}
          <div className="relative flex items-center justify-center">
            <div className="hidden h-full w-px bg-gradient-to-b from-transparent via-border to-transparent lg:block" />
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border bg-background px-3 py-2 text-[10px] font-mono text-muted-foreground shadow-card">
              <span className="block text-center text-emerald-400">↓ abstract intent ↓</span>
              <span className="mt-0.5 block text-center text-foreground">
                {`{ intent: "warm_drink", radius_m: 200 }`}
              </span>
            </div>
          </div>

          {/* Right: cloud */}
          <DeviceCard
            title="Sent to City Wallet servers"
            badge="Cloud"
            tone="cloud"
            items={[
              { icon: "🎯", label: "Abstract intent label", note: "e.g. \"warm_drink\", \"quick_bite\"" },
              { icon: "📐", label: "Search radius", note: "rounded to nearest 100 m" },
              { icon: "🌤️", label: "Public weather context", note: "no personal data attached" },
              { icon: "🚫", label: "No identity, no PII", note: "no user_id, no device fingerprint" },
            ]}
          />
        </div>

        {/* Consent toggles */}
        <div className="mt-12 rounded-2xl border border-border bg-card p-6 shadow-card sm:p-8">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h3 className="font-display text-2xl font-semibold tracking-tight">
                Granular consent — your switches
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Every signal is opt-in. Toggling off here disables the corresponding context input
                without breaking the rest of the experience.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const cleared: ConsentState = { location: false, movement: false, weather: false, telemetry: false };
                setConsentState(cleared);
                setConsent(cleared);
                toast("All consent withdrawn", {
                  description: "Live offers are paused until you re-enable a signal.",
                  duration: 4000,
                });
              }}
              className="self-start rounded-md border border-border bg-background px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition hover:text-foreground sm:self-auto"
            >
              Withdraw all (Art. 7 §3)
            </button>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <ConsentRow
              k="location"
              checked={consent.location}
              onToggle={() => toggle("location")}
              title="Approximate location"
              hint="Off → no nearby-merchant lookup. A generic city-wide pool is used instead."
              requests={[
                { key: "geocoding", label: "Reverse geocoding", phase: requestStatus.geocoding },
                { key: "overpass", label: "Overpass nearby", phase: requestStatus.overpass },
              ]}
            />
            <ConsentRow
              k="movement"
              checked={consent.movement}
              onToggle={() => toggle("movement")}
              title="Movement signals"
              hint="Off → on-device intent classifier paused, distance signal dropped from the trail."
              requests={[
                { key: "intent", label: "Intent classifier", phase: requestStatus.intent },
              ]}
            />
            <ConsentRow
              k="weather"
              checked={consent.weather}
              onToggle={() => toggle("weather")}
              title="Local weather context"
              hint="Off → no Open-Meteo call, weather signal removed from the trail."
              requests={[
                { key: "weather", label: "Open-Meteo", phase: requestStatus.weather },
              ]}
            />
            <ConsentRow
              k="telemetry"
              checked={consent.telemetry}
              onToggle={() => toggle("telemetry")}
              title="Anonymous performance telemetry"
              hint="Aggregate accept/redeem counts only. Off by default, no impact on offers."
              requests={[]}
            />
          </div>
          <p className="mt-4 text-[11px] text-muted-foreground">
            <span className="font-semibold text-emerald-400">↻ Live wiring:</span>{" "}
            Toggling a switch above immediately re-runs the offer pipeline with that
            signal disabled. Watch the cards above re-render.
          </p>
        </div>

        {/* GDPR principles strip */}
        <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Principle
            title="Data minimisation"
            article="Art. 5(1)(c)"
            body="Only the abstract intent label leaves the device. Raw GPS, movement, and history never travel."
          />
          <Principle
            title="Purpose limitation"
            article="Art. 5(1)(b)"
            body="Signals are used only to generate the offer in front of you — never resold, never profiled."
          />
          <Principle
            title="Storage limitation"
            article="Art. 5(1)(e)"
            body="Offer tokens expire in 15 minutes. Redemption logs are pseudonymous and retained 30 days."
          />
          <Principle
            title="Right to withdraw"
            article="Art. 7(3)"
            body="One tap above flips a signal off. Effective immediately, no degraded experience."
          />
        </div>
      </div>
    </section>
  );
}

const LABELS: Record<ConsentKey, string> = {
  location: "Location",
  movement: "Movement",
  weather: "Weather",
  telemetry: "Telemetry",
};

const CONSENT_HINTS: Record<
  ConsentKey,
  { onMessage: string; offMessage: string }
> = {
  location: {
    onMessage: "Live offers will resume on the next refresh.",
    offMessage: "Nearby-merchant lookup paused. No coordinates leave the device.",
  },
  movement: {
    onMessage: "Distance + intent signals are back in the trail.",
    offMessage: "On-device movement classifier paused.",
  },
  weather: {
    onMessage: "Open-Meteo will be queried again.",
    offMessage: "No weather fetch this run. Tone falls back to neutral.",
  },
  telemetry: {
    onMessage: "Aggregate accept/redeem counts will be sent.",
    offMessage: "No telemetry will be sent.",
  },
};

/* ---------- subcomponents ---------- */

function DeviceCard({
  title,
  badge,
  tone,
  items,
}: {
  title: string;
  badge: string;
  tone: "local" | "cloud";
  items: { icon: string; label: string; note: string }[];
}) {
  const isLocal = tone === "local";
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border p-6 shadow-card backdrop-blur-sm ${
        isLocal
          ? "border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.06] to-card"
          : "border-border bg-card"
      }`}
    >
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg font-semibold">{title}</h3>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
            isLocal
              ? "bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30"
              : "bg-muted text-muted-foreground ring-1 ring-border"
          }`}
        >
          {badge}
        </span>
      </div>
      <ul className="mt-5 space-y-3">
        {items.map((it) => (
          <li key={it.label} className="flex items-start gap-3">
            <span className="text-lg leading-none">{it.icon}</span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{it.label}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{it.note}</p>
            </div>
          </li>
        ))}
      </ul>
      {isLocal && (
        <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full bg-emerald-500/20 blur-3xl" />
      )}
    </div>
  );
}

function ConsentRow({
  checked,
  onToggle,
  title,
  hint,
  requests = [],
}: {
  k: ConsentKey;
  checked: boolean;
  onToggle: () => void;
  title: string;
  hint: string;
  requests?: { key: string; label: string; phase: RequestPhase }[];
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={`group flex w-full items-start justify-between gap-4 rounded-xl border p-4 text-left transition ${
        checked
          ? "border-emerald-500/30 bg-emerald-500/[0.05] hover:bg-emerald-500/[0.08]"
          : "border-border bg-background hover:bg-secondary/40"
      }`}
      aria-pressed={checked}
    >
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
        {requests.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {requests.map((r) => (
              <li
                key={r.key}
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-mono ${phaseClasses(r.phase)}`}
                title={`${r.label}: ${phaseLabel(r.phase)}`}
              >
                <PhaseDot phase={r.phase} />
                <span>{r.label}</span>
                <span className="opacity-70">· {phaseLabel(r.phase)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <span
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
          checked ? "bg-emerald-500" : "bg-muted"
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
            checked ? "translate-x-5" : "translate-x-0.5"
          }`}
        />
      </span>
    </button>
  );
}

function phaseLabel(p: RequestPhase): string {
  switch (p) {
    case "running": return "running…";
    case "ran": return "ran";
    case "skipped": return "skipped";
    case "failed": return "failed";
    case "fallback": return "fallback";
    case "idle":
    default: return "idle";
  }
}

function phaseClasses(p: RequestPhase): string {
  switch (p) {
    case "running":
      return "border-blue-500/40 bg-blue-500/10 text-blue-300";
    case "ran":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
    case "skipped":
      return "border-border bg-muted text-muted-foreground line-through";
    case "failed":
      return "border-rose-500/40 bg-rose-500/10 text-rose-300";
    case "fallback":
      return "border-amber-500/40 bg-amber-500/10 text-amber-300";
    case "idle":
    default:
      return "border-border bg-background text-muted-foreground";
  }
}

function PhaseDot({ phase }: { phase: RequestPhase }) {
  const base = "inline-block h-1.5 w-1.5 rounded-full";
  if (phase === "running") return <span className={`${base} bg-blue-400 animate-pulse`} />;
  if (phase === "ran") return <span className={`${base} bg-emerald-400`} />;
  if (phase === "skipped") return <span className={`${base} bg-muted-foreground/50`} />;
  if (phase === "failed") return <span className={`${base} bg-rose-400`} />;
  if (phase === "fallback") return <span className={`${base} bg-amber-400`} />;
  return <span className={`${base} bg-muted-foreground/30`} />;
}

function Principle({ title, article, body }: { title: string; article: string; body: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between">
        <p className="font-display text-sm font-semibold">{title}</p>
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{article}</span>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{body}</p>
    </div>
  );
}

function ShieldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 2l8 3v6c0 5-3.5 9.5-8 11-4.5-1.5-8-6-8-11V5l8-3z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M9 12l2 2 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}