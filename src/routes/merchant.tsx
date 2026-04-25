import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";

export const Route = createFileRoute("/merchant")({
  head: () => ({
    meta: [
      { title: "Merchant view — City Wallet" },
      { name: "description", content: "Set goals and guardrails. The AI writes the offers. See accept rates, redemption and cashback paid in aggregate." },
      { property: "og:title", content: "City Wallet — Merchant view" },
      { property: "og:description", content: "Local merchants get the algorithm Amazon has — without the analyst team." },
    ],
  }),
  component: Merchant,
});

function Merchant() {
  const [goal, setGoal] = useState("Fill quiet lunch hour");
  const [maxDiscount, setMaxDiscount] = useState(20);
  const [item, setItem] = useState("Warm drinks & pastries");
  const [tone, setTone] = useState<"warm" | "playful" | "factual">("warm");
  const [active, setActive] = useState(true);

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex items-end justify-between gap-6 flex-wrap">
          <div>
            <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Merchant portal · S-Markt &amp; Mehrwert</p>
            <h1 className="mt-1 font-display text-4xl font-semibold tracking-tight">Café Müller, Stuttgart</h1>
            <p className="mt-1 text-muted-foreground">Set the rules. The AI writes the offers.</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2 shadow-card">
            <div className={`h-2.5 w-2.5 rounded-full ${active ? "bg-success animate-pulse-ring" : "bg-muted-foreground"}`} />
            <span className="text-sm font-medium">{active ? "Live · generating" : "Paused"}</span>
            <button onClick={() => setActive(!active)} className="rounded-md border border-border px-2 py-1 text-xs">{active ? "Pause" : "Resume"}</button>
          </div>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-3">
          <KPI label="Offers generated · 7d" value="1,284" delta="+18%" />
          <KPI label="Accept rate" value="34.2%" delta="+9.1pp vs static coupons" />
          <KPI label="Cashback paid · 7d" value="€312.40" delta="Avg basket +€4.20" />
        </div>

        <div className="mt-8 grid gap-6 lg:grid-cols-[440px_1fr]">
          <section className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <h2 className="font-display text-lg font-semibold">Rules &amp; goals</h2>
            <p className="text-sm text-muted-foreground">You set guardrails. The AI handles the creative.</p>

            <div className="mt-5 space-y-4">
              <Field label="Goal">
                <select value={goal} onChange={(e) => setGoal(e.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm">
                  <option>Fill quiet lunch hour</option>
                  <option>Move surplus inventory before close</option>
                  <option>Drive first-time visitors</option>
                  <option>Reward returning customers</option>
                </select>
              </Field>

              <Field label={`Max discount: ${maxDiscount}%`}>
                <input type="range" min={5} max={40} value={maxDiscount} onChange={(e) => setMaxDiscount(+e.target.value)} className="w-full accent-[oklch(0.55_0.22_262)]" />
              </Field>

              <Field label="Item hint (optional)">
                <input value={item} onChange={(e) => setItem(e.target.value)} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" />
              </Field>

              <Field label="Tone">
                <div className="flex gap-2">
                  {(["warm","playful","factual"] as const).map((t) => (
                    <button key={t} onClick={() => setTone(t)} className={`flex-1 rounded-md border px-3 py-1.5 text-xs capitalize transition ${tone === t ? "border-brand bg-brand text-brand-foreground" : "border-border bg-background"}`}>{t}</button>
                  ))}
                </div>
              </Field>

              <Field label="Active context triggers">
                <div className="flex flex-wrap gap-1.5">
                  {["cold weather","rain","low transaction density","weekday lunch","local event nearby"].map((t) => (
                    <span key={t} className="rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[11px]">{t}</span>
                  ))}
                </div>
              </Field>
            </div>

            <button className="mt-6 w-full rounded-lg bg-gradient-brand py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated">Save campaign</button>
          </section>

          <section className="space-y-6">
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold">7-day performance</h2>
                <span className="text-[11px] uppercase tracking-widest text-muted-foreground">accept rate by hour</span>
              </div>
              <BarChart />
              <div className="mt-3 grid grid-cols-3 gap-3 text-xs text-muted-foreground">
                <Legend color="oklch(0.55 0.22 262)" label="City Wallet (generated)" />
                <Legend color="oklch(0.78 0.16 75)" label="Static coupons (last quarter)" />
                <Legend color="oklch(0.7 0.17 158)" label="Net-new customers" />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <h2 className="font-display text-lg font-semibold">Recent offers (auto-generated)</h2>
              <ul className="mt-4 divide-y divide-border">
                {RECENT.map((o) => (
                  <li key={o.id} className="flex items-center justify-between py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{o.headline}</p>
                      <p className="text-xs text-muted-foreground">{o.context} · {o.discount}</p>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-muted-foreground">{o.shown} shown</span>
                      <span className={`rounded-full px-2 py-0.5 font-semibold ${o.accept >= 0.3 ? "bg-success/15 text-success" : "bg-warning/15 text-[oklch(0.55_0.16_75)]"}`}>{Math.round(o.accept * 100)}% accepted</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

const RECENT = [
  { id: 1, headline: "Cold outside? Your cappuccino is waiting.", context: "11°C · Tue 11:47 · density 18%", discount: "−15% · cappuccino", shown: 142, accept: 0.41 },
  { id: 2, headline: "Fresh cinnamon rolls in 4 minutes.", context: "Sunny · Sat 09:12 · density 62%", discount: "−10% · pastry", shown: 88, accept: 0.27 },
  { id: 3, headline: "Rain in 8 min — warm up first?", context: "Rain incoming · Wed 16:30", discount: "−12% · hot drinks", shown: 211, accept: 0.36 },
  { id: 4, headline: "VfB matchday: pre-game espresso, on us.", context: "Local event · Sat 14:00", discount: "−20% · espresso", shown: 96, accept: 0.48 },
];

function KPI({ label, value, delta }: { label: string; value: string; delta: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-2 font-display text-3xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-success">{delta}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: color }} />{label}</div>
  );
}

function BarChart() {
  const hours = [9,10,11,12,13,14,15,16,17,18];
  const wallet = [12,18,32,41,38,22,18,28,34,30];
  const baseline = [8,9,12,16,15,10,9,11,13,12];
  const max = 50;
  return (
    <div className="mt-4 flex h-48 items-end gap-2">
      {hours.map((h, i) => (
        <div key={h} className="flex flex-1 flex-col items-center gap-1">
          <div className="flex w-full items-end justify-center gap-1">
            <div className="w-1/2 rounded-t bg-[oklch(0.78_0.16_75)]" style={{ height: `${(baseline[i]/max)*100}%` }} />
            <div className="w-1/2 rounded-t bg-gradient-brand" style={{ height: `${(wallet[i]/max)*100}%` }} />
          </div>
          <span className="text-[10px] text-muted-foreground">{h}</span>
        </div>
      ))}
    </div>
  );
}