import { useEffect, useState } from "react";

type Step = {
  id: string;
  emoji: string;
  title: string;
  body: string;
  signals?: { label: string; tone: "default" | "brand" | "success" | "warn" }[];
  /** A small visual scene rendered inside the modal */
  scene: "context" | "compose" | "card" | "redeem";
};

const STEPS: Step[] = [
  {
    id: "scene",
    emoji: "🌧️",
    title: "Tuesday · 14:02 · Stuttgart old town",
    body: "Zeeshan is 28, works in marketing, walking past the cathedral. It just started drizzling. She has 12 minutes before her next call.",
    signals: [
      { label: "🌧 11°C, light rain", tone: "default" },
      { label: "⏰ Tue 14:02", tone: "default" },
      { label: "📍 Königstraße", tone: "default" },
    ],
    scene: "context",
  },
  {
    id: "compose",
    emoji: "🧠",
    title: "City Wallet detects the moment",
    body: "Six live signals fuse on-device. Café Müller — 80 m away — has Payone density 0.18 (well below their Tuesday baseline of 0.42). Quiet hour. Hot drinks make sense.",
    signals: [
      { label: "📉 Payone density 0.18", tone: "warn" },
      { label: "📍 80 m away", tone: "default" },
      { label: "🧭 Walking pace", tone: "default" },
      { label: "🌧 Weather match", tone: "brand" },
    ],
    scene: "compose",
  },
  {
    id: "offer",
    emoji: "☕",
    title: "An offer is generated — for this exact moment",
    body: 'The AI writes a brand-new card. No catalog. No template. Headline tuned to the weather, discount sized to fill the quiet half-hour.',
    signals: [
      { label: "Brand-new copy", tone: "brand" },
      { label: "−15% · 12-min window", tone: "success" },
    ],
    scene: "card",
  },
  {
    id: "redeem",
    emoji: "✅",
    title: "Zeeshan taps Claim. Café Müller scans. Done.",
    body: "A signed token + QR code unlock at the counter. The merchant marks it redeemed. Zeeshan's wallet updates in seconds. Cashback settles via Payone.",
    signals: [
      { label: "🔐 Signed token", tone: "default" },
      { label: "📷 QR scan", tone: "default" },
      { label: "🛡 No PII stored", tone: "success" },
    ],
    scene: "redeem",
  },
];

export function MeetZeeshanWalkthrough({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);

  // Reset on open
  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  // ESC to close
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setStep((s) => Math.min(STEPS.length - 1, s + 1));
      if (e.key === "ArrowLeft") setStep((s) => Math.max(0, s - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const cur = STEPS[step];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-background/80 p-3 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Meet Zeeshan walkthrough"
    >
      <div className="relative flex w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-elevated">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/40 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest text-brand">
              Meet Zeeshan
            </span>
            <span className="text-[11px] text-muted-foreground">
              Step {step + 1} of {STEPS.length}
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-secondary"
            aria-label="Close walkthrough"
          >
            Close ✕
          </button>
        </div>

        {/* Progress dots */}
        <div className="flex items-center gap-1 px-4 pt-3">
          {STEPS.map((s, i) => (
            <button
              key={s.id}
              onClick={() => setStep(i)}
              aria-label={`Jump to step ${i + 1}`}
              className={`h-1.5 flex-1 rounded-full transition ${
                i <= step ? "bg-brand" : "bg-border"
              }`}
            />
          ))}
        </div>

        {/* Body */}
        <div className="grid gap-4 p-5 sm:grid-cols-[1fr_280px] sm:gap-6 sm:p-6">
          <div className="min-w-0">
            <div className="text-3xl">{cur.emoji}</div>
            <h3 className="mt-2 font-display text-xl font-semibold leading-tight sm:text-2xl">
              {cur.title}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">{cur.body}</p>

            {cur.signals && (
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {cur.signals.map((s, i) => (
                  <li
                    key={i}
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                      s.tone === "brand"
                        ? "border-brand/40 bg-brand-soft text-brand"
                        : s.tone === "success"
                        ? "border-success/40 bg-success/10 text-success"
                        : s.tone === "warn"
                        ? "border-warning/40 bg-warning/10 text-[oklch(0.45_0.16_75)]"
                        : "border-border bg-background text-foreground"
                    }`}
                  >
                    {s.label}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Scene preview */}
          <div className="rounded-2xl border border-border bg-gradient-to-br from-secondary/40 to-card p-4">
            <Scene kind={cur.scene} />
          </div>
        </div>

        {/* Footer nav */}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-secondary/40 px-4 py-3">
          <button
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50"
          >
            ← Back
          </button>
          {step < STEPS.length - 1 ? (
            <button
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
              className="rounded-md bg-gradient-brand px-4 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated active:scale-[0.98]"
            >
              Next →
            </button>
          ) : (
            <button
              onClick={onClose}
              className="rounded-md bg-gradient-brand px-4 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated active:scale-[0.98]"
            >
              Try it live ↑
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Scene({ kind }: { kind: Step["scene"] }) {
  if (kind === "context") {
    return (
      <div className="space-y-2 text-[11px] text-muted-foreground">
        <p className="text-[10px] font-semibold uppercase tracking-widest">Live context</p>
        <Row k="Weather" v="🌧 11°C, light rain" />
        <Row k="Time" v="Tue · 14:02" />
        <Row k="Place" v="Königstraße, Stuttgart" />
        <Row k="Walking" v="~83 m/min" />
        <Row k="Battery" v="84% · OK" />
      </div>
    );
  }
  if (kind === "compose") {
    return (
      <div className="space-y-2 text-[11px]">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Why this offer right now
        </p>
        <ul className="space-y-1.5">
          <SignalRow icon="🌧" label="Weather match" detail="Hot drinks index +27%" />
          <SignalRow icon="⏰" label="Tue 14:02" detail="Café quiet window" />
          <SignalRow icon="📉" label="Density 0.18" detail="Below Tuesday baseline 0.42" />
          <SignalRow icon="📍" label="80 m" detail="<1 min walk · same block" />
        </ul>
      </div>
    );
  }
  if (kind === "card") {
    return (
      <div className="overflow-hidden rounded-xl border border-border bg-background p-3 shadow-card">
        <div className="flex items-start justify-between">
          <div className="text-2xl">☕</div>
          <span className="rounded-full bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success">−15%</span>
        </div>
        <p className="mt-2 font-display text-sm font-semibold leading-tight">
          Cold outside? Your cappuccino is waiting.
        </p>
        <p className="mt-1 text-[11px] text-muted-foreground">Café Müller · 80m · valid 12 min</p>
        <div className="mt-2 flex items-center justify-between text-[10px]">
          <span className="text-foreground">€2.80</span>
          <span className="line-through text-muted-foreground">€3.30</span>
        </div>
        <button className="mt-2 w-full rounded-md bg-gradient-brand py-1.5 text-[11px] font-semibold text-brand-foreground shadow-elevated">
          Claim in-store
        </button>
      </div>
    );
  }
  // redeem
  return (
    <div className="space-y-2 text-[11px]">
      <div className="rounded-xl border border-border bg-background p-3 text-center">
        <div className="mx-auto h-24 w-24 rounded-md bg-foreground/90 [background-image:repeating-linear-gradient(0deg,transparent_0_3px,oklch(0.95_0_0)_3px_4px),repeating-linear-gradient(90deg,transparent_0_3px,oklch(0.95_0_0)_3px_4px)]" />
        <p className="mt-2 font-mono text-[12px] tracking-[0.25em] text-foreground">7K2P · X9LM · QR3T</p>
        <p className="mt-1 text-[10px] text-muted-foreground">Show this · staff scans</p>
      </div>
      <div className="rounded-xl border border-success/40 bg-success/10 p-2 text-center text-success">
        ✓ Redeemed at Café Müller — settled via Payone
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center justify-between rounded-md border border-border bg-background px-2 py-1">
      <span className="text-muted-foreground">{k}</span>
      <span className="font-medium text-foreground">{v}</span>
    </div>
  );
}

function SignalRow({ icon, label, detail }: { icon: string; label: string; detail: string }) {
  return (
    <li className="flex items-start gap-2 rounded-md border border-border bg-background px-2 py-1.5">
      <span aria-hidden>{icon}</span>
      <div className="min-w-0">
        <p className="font-medium text-foreground">{label}</p>
        <p className="text-[10px] text-muted-foreground">{detail}</p>
      </div>
    </li>
  );
}