import { createFileRoute, Link } from "@tanstack/react-router";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy by design — City Wallet" },
      { name: "description", content: "On-device intent inference, GDPR-aligned data flows, and consent-first defaults. How City Wallet keeps Zeeshan's movement data on Zeeshan's phone." },
      { property: "og:title", content: "City Wallet — Privacy by design" },
      { property: "og:description", content: "Movement data never leaves the device. Only abstract intent is shared." },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-4xl px-6 py-16">
        <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">GDPR · Privacy by design</p>
        <h1 className="mt-2 font-display text-5xl font-semibold tracking-tight text-balance">Zeeshan's location stays on Zeeshan's phone.</h1>
        <p className="mt-5 text-lg text-muted-foreground">
          The hardest part of context-aware offers isn't the AI — it's earning the right to use the signal. City Wallet is built so the most sensitive data (movement, dwell time, repeat visits) is processed locally on the device, and only an abstract <em>intent</em> reaches the server.
        </p>

        <div className="mt-12 grid gap-4 sm:grid-cols-2">
          <Card title="On-device SLM" body="A small language model (Phi-3 / Gemma class) infers user intent — browsing, commuting, stationary — directly on the phone. The raw GPS trace never leaves." />
          <Card title="Abstract intent uplink" body='Only a token like {"intent":"browsing-near-quiet-cafe"} is sent to the offer engine. No coordinates, no identifiers, no history.' />
          <Card title="Merchant-side rules" body="Merchants set goals and guardrails — not user data. They never see who Zeeshan is, only that an offer was shown and the aggregate accept rate." />
          <Card title="Consent-first" body="Each context category (location, weather, events, transactions) is a separate granular consent. Default is least-privilege. Revocation is one tap." />
          <Card title="Cashback over coupons" body="The simplest redemption path uses Payone post-transaction cashback — no scanning, no sharing identity at the till." />
          <Card title="EU data residency" body="Aggregation, model serving and analytics run in EU regions. DSV-Gruppe operates under German banking-grade controls." />
        </div>

        <div className="mt-14 rounded-2xl border border-border bg-card p-8 shadow-card">
          <h2 className="font-display text-xl font-semibold">Data flow at a glance</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3 text-sm">
            <Step n="01" t="On device" b="GPS, accelerometer, app context → SLM → intent token." />
            <Step n="02" t="Edge" b="Intent + city + weather + Payone density → offer engine generates." />
            <Step n="03" t="Display" b="Offer streamed back as a GenUI widget. Accept/dismiss is local." />
          </div>
        </div>

        <div className="mt-12 flex items-center justify-between rounded-2xl border border-border bg-card p-6 shadow-card">
          <p className="text-sm text-muted-foreground">Want to see the loop end-to-end?</p>
          <Link to="/demo" className="rounded-lg bg-gradient-brand px-4 py-2 text-sm font-semibold text-brand-foreground shadow-elevated">Open the live demo →</Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function Card({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-card">
      <h3 className="font-display text-sm font-semibold">{title}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

function Step({ n, t, b }: { n: string; t: string; b: string }) {
  return (
    <div className="rounded-lg border border-border bg-background p-4">
      <p className="font-display text-xs font-semibold text-brand">{n}</p>
      <p className="mt-1 font-medium">{t}</p>
      <p className="mt-1 text-xs text-muted-foreground">{b}</p>
    </div>
  );
}