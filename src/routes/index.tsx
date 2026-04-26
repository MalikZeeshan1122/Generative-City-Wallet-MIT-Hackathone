import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import { LiveOffersExperience } from "@/components/LiveOffersExperience";
import { MeetZeeshanWalkthrough } from "../components/MeetZeeshanWalkthrough.tsx";
import { PrivacyByDesign } from "@/components/PrivacyByDesign";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "City Wallet — Hyperpersonalized local offers, generated in real time" },
      { name: "description", content: "An AI-powered city wallet that detects context — weather, time, location, transaction density — and generates the perfect local offer for the moment. Built for the MIT Hackathon with DSV-Gruppe." },
      { property: "og:title", content: "City Wallet — Generative offers for anyone, anywhere" },
      { property: "og:description", content: "Real-time context. Generative UI. Privacy by design. The wallet that knows the moment." },
    ],
  }),
  component: Index,
});

function Index() {
  const [zeeshanOpen, setZeeshanOpen] = useState(false);
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main>
        {/* Floating "Meet Zeeshan" launcher — surfaces the brief's exact scenario in 4 steps */}
        <button
          type="button"
          onClick={() => setZeeshanOpen(true)}
          className="fixed bottom-3 left-3 z-[55] inline-flex items-center gap-2 rounded-full border border-border bg-card/95 px-3 py-1.5 text-[11px] font-semibold text-foreground shadow-elevated backdrop-blur-md transition hover:bg-secondary active:scale-[0.98] sm:bottom-6 sm:left-6 sm:text-xs"
        >
          <span className="h-2 w-2 rounded-full bg-success animate-pulse-ring" aria-hidden />
          ▶ Meet Zeeshan · 4-step demo
        </button>
        <MeetZeeshanWalkthrough open={zeeshanOpen} onClose={() => setZeeshanOpen(false)} />

        {/* LIVE OFFERS — auto-detect location, real cafés, AI-generated offers as popups */}
        <LiveOffersExperience />

        {/* HERO */}
        <section className="relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-glow" aria-hidden />
          <div className="relative mx-auto grid max-w-7xl gap-12 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-2 lg:py-28">
            <div className="flex flex-col justify-center">
              <div className="mb-6 inline-flex w-fit items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-muted-foreground shadow-card">
                <span className="h-2 w-2 rounded-full bg-success animate-pulse-ring" />
                MIT Hackathon · Challenge 01 · DSV-Gruppe
              </div>
              <h1 className="font-display text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-7xl">
                The wallet that knows{" "}
                <span className="bg-gradient-brand bg-clip-text text-transparent">the moment.</span>
              </h1>
              <p className="mt-6 max-w-xl text-base text-muted-foreground sm:text-lg">
                It's 11°C. Zeeshan has twelve minutes. A café 80 metres away just brewed a fresh batch and is unusually quiet.
                <span className="text-foreground"> City Wallet generates the offer that already should have existed</span> — written, priced and delivered in the next three seconds.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link to="/demo" className="inline-flex items-center gap-2 rounded-lg bg-gradient-brand px-5 py-3 text-sm font-medium text-brand-foreground shadow-elevated transition hover:opacity-95">
                  See Zeeshan's moment →
                </Link>
                <Link to="/merchant" className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-5 py-3 text-sm font-medium text-foreground transition hover:bg-secondary">
                  Merchant view
                </Link>
              </div>
              <div className="mt-10 flex items-center gap-6 text-xs text-muted-foreground">
                <Stat label="Context signals live" value="6" />
                <Stat label="Sec to comprehend" value="<3" />
                <Stat label="On-device intent" value="100%" />
              </div>
            </div>

            {/* Phone preview */}
            <div className="relative flex items-center justify-center">
              <div className="origin-center scale-90 sm:scale-100">
              <PhoneFrame>
                <div className="absolute inset-0 bg-gradient-to-b from-[oklch(0.18_0.04_265)] via-[oklch(0.22_0.05_265)] to-[oklch(0.16_0.04_265)] p-5 text-white">
                  <div className="flex items-center justify-between text-[10px] opacity-80">
                    <span>11:47</span>
                    <span>5G · 84%</span>
                  </div>
                  <div className="mt-12 space-y-3">
                    <div className="flex items-center gap-2 text-[10px] uppercase tracking-widest opacity-60">
                      <span className="h-1.5 w-1.5 rounded-full bg-[oklch(0.7_0.17_158)]" /> City Wallet
                    </div>
                    <div className="rounded-2xl bg-white/10 p-4 backdrop-blur-md ring-1 ring-white/20 animate-float-up">
                      <div className="flex items-start justify-between">
                        <div className="text-3xl">☕</div>
                        <span className="rounded-full bg-[oklch(0.7_0.17_158)]/30 px-2 py-0.5 text-[10px] font-medium text-[oklch(0.85_0.17_158)]">−15%</span>
                      </div>
                      <p className="mt-3 font-display text-lg leading-tight">Cold outside?<br/>Your cappuccino is waiting.</p>
                      <p className="mt-2 text-xs opacity-70">Café Müller · 80m · valid 15 min</p>
                      <button className="mt-4 w-full rounded-lg bg-white py-2 text-xs font-semibold text-[oklch(0.18_0.04_265)]">Claim in-store</button>
                    </div>
                    <p className="px-1 text-[10px] opacity-50">Generated in this moment from: 11°C · Tue 11:47 · low demand · 80m away</p>
                  </div>
                </div>
              </PhoneFrame>
              </div>
            </div>
          </div>
        </section>

        {/* THREE MODULES */}
        <section className="border-t border-border/60 bg-secondary/40">
          <div className="mx-auto max-w-7xl px-6 py-20">
            <div className="mx-auto max-w-2xl text-center">
              <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Three modules. One loop.</p>
              <h2 className="mt-3 font-display text-4xl font-semibold tracking-tight text-balance">
                Context → Generation → Redemption
              </h2>
              <p className="mt-4 text-muted-foreground">
                Not a coupon database. A real-time context layer where offers don't exist until the moment they are needed.
              </p>
            </div>

            <div className="mt-14 grid gap-6 md:grid-cols-3">
              <ModuleCard
                step="01"
                title="Context Sensing Layer"
                body="Aggregates weather (DWD/OpenWeatherMap), time, location, local events and Payone transaction density into a composite state that triggers the engine."
                bullets={["Weather + time", "Geo-fenced location", "Payone density signal", "Configurable per city"]}
              />
              <ModuleCard
                step="02"
                title="Generative Offer Engine"
                body="Merchant sets the goal. The AI writes the offer — headline, copy, item, discount, tone — for this exact user, this exact minute. Streamed as a GenUI widget."
                bullets={["LLM tool-calling", "Merchant guardrails", "Tone-matched copy", "Re-renders on context change"]}
              />
              <ModuleCard
                step="03"
                title="Seamless Checkout"
                body="Tap to claim. A dynamic redemption token is issued, the merchant scans, the cashback lands. The loop closes in under a minute."
                bullets={["Dynamic QR / token", "Simulated POS scan", "Cashback fallback", "Aggregate analytics"]}
              />
            </div>
          </div>
        </section>

        {/* WHY */}
        <section className="mx-auto max-w-7xl px-6 py-20">
          <div className="grid gap-10 lg:grid-cols-2">
            <div>
              <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Why this matters</p>
              <h2 className="mt-3 font-display text-4xl font-semibold tracking-tight text-balance">
                The corner café needs the same algorithm Amazon has.
              </h2>
              <p className="mt-5 text-muted-foreground">
                Static loyalty programmes have failed local retail. DSV-Gruppe sits at the intersection of payments (Payone), merchant portals (S-Markt &amp; Mehrwert) and regional banking — a position no global platform can replicate. City Wallet turns that into an algorithmic edge for every Sparkasse-connected merchant.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Pill k="Static offers" v="A 30-day 10% coupon does nothing for a slow Tuesday." />
              <Pill k="No algorithm" v="Local merchants can't outspend Amazon's recommender." />
              <Pill k="Context blindness" v="The data exists. The connective tissue doesn't." />
              <Pill k="Privacy" v="Movement data stays on-device. Only intent is shared." />
            </div>
          </div>

          <div className="mt-14 flex flex-col items-center justify-between gap-4 rounded-2xl border border-border bg-card p-8 shadow-card sm:flex-row">
            <div>
              <h3 className="font-display text-xl font-semibold">Watch the loop close in 60 seconds.</h3>
              <p className="text-sm text-muted-foreground">Live context → generated offer → simulated checkout → merchant dashboard.</p>
            </div>
            <Link to="/demo" className="inline-flex items-center gap-2 rounded-lg bg-gradient-brand px-5 py-3 text-sm font-medium text-brand-foreground shadow-elevated">
              Open the live demo →
            </Link>
          </div>
        </section>

        {/* PRIVACY BY DESIGN — GDPR panel for the brief's "Be honest about privacy" criterion */}
        <PrivacyByDesign />
      </main>
      <SiteFooter />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="font-display text-2xl font-semibold text-foreground">{value}</p>
      <p className="mt-1 text-xs uppercase tracking-wider">{label}</p>
    </div>
  );
}

function ModuleCard({ step, title, body, bullets }: { step: string; title: string; body: string; bullets: string[] }) {
  return (
    <div className="group relative overflow-hidden rounded-2xl border border-border bg-card p-6 shadow-card transition hover:shadow-elevated">
      <div className="flex items-center gap-3">
        <span className="font-display text-xs font-semibold text-brand">{step}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      <h3 className="mt-3 font-display text-xl font-semibold">{title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      <ul className="mt-4 space-y-1.5 text-xs text-muted-foreground">
        {bullets.map((b) => (
          <li key={b} className="flex items-center gap-2">
            <span className="h-1 w-1 rounded-full bg-brand" /> {b}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Pill({ k, v }: { k: string; v: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="font-display text-sm font-semibold">{k}</p>
      <p className="mt-1 text-xs text-muted-foreground">{v}</p>
    </div>
  );
}

export function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative h-[640px] w-[320px] rounded-[44px] border-[10px] border-[oklch(0.16_0.04_265)] bg-[oklch(0.16_0.04_265)] shadow-elevated">
      <div className="absolute left-1/2 top-2 z-10 h-5 w-32 -translate-x-1/2 rounded-full bg-black" />
      <div className="relative h-full w-full overflow-hidden rounded-[34px] bg-background">{children}</div>
    </div>
  );
}
