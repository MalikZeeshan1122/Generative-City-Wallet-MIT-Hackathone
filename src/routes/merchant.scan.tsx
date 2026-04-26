import { createFileRoute, Link, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import { getOfferByToken, redeemOffer, getRecentActivity } from "@/server/offers";

const searchSchema = z.object({
  token: z.string().trim().min(1).max(64).optional(),
});

export const Route = createFileRoute("/merchant/scan")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({
    meta: [
      { title: "Merchant scan — City Wallet" },
      { name: "description", content: "Validate and redeem a customer offer token." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ScanPage,
});

type Lookup =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "found"; data: any }
  | { state: "missing"; reason: string };

function ScanPage() {
  const search = useSearch({ from: "/merchant/scan" });
  const [token, setToken] = useState<string>(search.token ?? "");
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  const [redeeming, setRedeeming] = useState(false);
  const [recent, setRecent] = useState<Array<{ event: string; merchant_name: string | null; city: string | null; occurred_at: string }>>([]);

  // Auto-look up if token came from QR scan
  useEffect(() => {
    if (search.token) {
      void doLookup(search.token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.token]);

  // Recent activity refresh
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      getRecentActivity({ data: { limit: 10 } })
        .then((r) => alive && setRecent(r.events as never))
        .catch(() => {});
    refresh();
    const id = window.setInterval(refresh, 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  async function doLookup(t: string) {
    const clean = t.trim().toUpperCase();
    if (!clean) {
      setLookup({ state: "missing", reason: "Enter a token first." });
      return;
    }
    setLookup({ state: "loading" });
    try {
      const r = await getOfferByToken({ data: { token: clean } });
      if (!r.offer) {
        setLookup({ state: "missing", reason: "Token not found." });
      } else {
        setLookup({ state: "found", data: r.offer });
      }
    } catch (e) {
      setLookup({ state: "missing", reason: e instanceof Error ? e.message : "Lookup failed." });
    }
  }

  async function doRedeem() {
    if (lookup.state !== "found") return;
    setRedeeming(true);
    try {
      const res = await redeemOffer({ data: { token: lookup.data.token } });
      if (res.ok) {
        toast.success(`Redeemed for ${res.merchantName}`, {
          description: `−${(lookup.data.offer?.discountPct ?? 0)}% on ${lookup.data.offer?.itemName ?? lookup.data.offer?.headline ?? "item"}`,
        });
        // Re-fetch the row so the page shows the redeemed state
        await doLookup(lookup.data.token);
      } else {
        toast.error("Redeem failed", { description: res.error });
      }
    } finally {
      setRedeeming(false);
    }
  }

  const status = lookup.state === "found" ? (lookup.data.status as string) : null;
  const isRedeemed = status === "redeemed";
  const expiresAt = lookup.state === "found" && lookup.data.expires_at
    ? new Date(lookup.data.expires_at).getTime()
    : null;
  const isExpired = !!(expiresAt && expiresAt < Date.now());

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Merchant tool</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Validate &amp; redeem
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Type the customer's 12-character code, or open the QR scanner on your phone — that scan opens this page with the token pre-filled.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void doLookup(token);
          }}
          className="mt-6 rounded-2xl border border-border bg-card p-5 shadow-card"
        >
          <label htmlFor="token" className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
            Offer token
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input
              id="token"
              value={token}
              onChange={(e) => setToken(e.target.value.toUpperCase())}
              placeholder="e.g. AB23 X7QP K9LM"
              maxLength={20}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="flex-1 rounded-md border border-border bg-background px-3 py-2 font-mono text-base tracking-[0.3em] uppercase text-foreground focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <button
              type="submit"
              className="rounded-md bg-gradient-brand px-4 py-2 text-sm font-semibold text-brand-foreground shadow-elevated hover:opacity-95 active:scale-[0.98]"
            >
              Look up
            </button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">
            Tip: any QR scanner app will open the verify URL automatically — no special hardware needed.
          </p>
        </form>

        {lookup.state === "loading" && (
          <div className="mt-6 animate-pulse rounded-2xl border border-border bg-card p-6">
            <div className="h-5 w-2/3 rounded bg-secondary" />
            <div className="mt-3 h-4 w-1/2 rounded bg-secondary" />
          </div>
        )}

        {lookup.state === "missing" && (
          <div className="mt-6 rounded-2xl border border-warning/40 bg-warning/10 p-5 text-sm text-warning">
            <p className="font-semibold">{lookup.reason}</p>
            <p className="mt-1 text-muted-foreground">Double-check the token and try again.</p>
          </div>
        )}

        {lookup.state === "found" && (
          <div className="mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-elevated">
            <div className="flex items-start justify-between gap-4 border-b border-border bg-gradient-to-br from-card to-secondary/40 p-5">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">{lookup.data.merchant_name}</p>
                <h2 className="mt-1 font-display text-xl font-semibold leading-tight">
                  {lookup.data.offer?.emoji ? `${lookup.data.offer.emoji} ` : ""}{lookup.data.offer?.headline}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{lookup.data.offer?.body}</p>
              </div>
              <span className="shrink-0 rounded-full bg-success/15 px-3 py-1 text-sm font-semibold text-success">
                −{lookup.data.offer?.discountPct ?? 0}%
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[11px] text-muted-foreground">
              <span className="font-mono tracking-[0.25em] text-foreground">{lookup.data.token}</span>
              <span>
                <span className="font-medium text-foreground">€{Number(lookup.data.offer?.priceAfter ?? 0).toFixed(2)}</span>{" "}
                <span className="line-through">€{Number(lookup.data.offer?.priceBefore ?? 0).toFixed(2)}</span>
              </span>
              <span>
                Status:{" "}
                <span
                  className={
                    isRedeemed ? "font-semibold text-success" :
                    isExpired ? "font-semibold text-warning" :
                    "font-semibold text-foreground"
                  }
                >
                  {isRedeemed ? "redeemed" : isExpired ? "expired" : status}
                </span>
              </span>
            </div>

            <div className="border-t border-border bg-secondary/30 px-5 py-4">
              {isRedeemed ? (
                <p className="text-sm text-success">
                  ✅ Already marked redeemed
                  {lookup.data.redeemed_at ? ` at ${new Date(lookup.data.redeemed_at).toLocaleTimeString()}` : ""}.
                </p>
              ) : isExpired ? (
                <p className="text-sm text-warning">⌛ Offer expired — do not honor.</p>
              ) : (
                <button
                  type="button"
                  disabled={redeeming}
                  onClick={doRedeem}
                  className="inline-flex items-center gap-2 rounded-md bg-success px-4 py-2 text-sm font-semibold text-success-foreground shadow-elevated hover:opacity-95 active:scale-[0.98] disabled:opacity-60"
                >
                  {redeeming ? "Redeeming…" : "✓ Mark redeemed"}
                </button>
              )}
              <p className="mt-2 text-[11px] text-muted-foreground">
                Redeeming locks the token and updates the customer's screen within seconds.
              </p>
            </div>
          </div>
        )}

        {/* Live recent activity feed */}
        <div className="mt-10 rounded-2xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Live</p>
              <h3 className="mt-1 font-display text-lg font-semibold">Recent activity</h3>
            </div>
            <Link to="/merchant" className="rounded-md border border-border bg-background px-3 py-1.5 text-[11px] font-medium text-foreground hover:bg-secondary">
              Open dashboard →
            </Link>
          </div>
          {recent.length === 0 ? (
            <p className="mt-4 text-xs text-muted-foreground">Nothing yet. Generate an offer from the homepage to see it appear here.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border">
              {recent.map((e, i) => (
                <li key={i} className="flex items-center justify-between gap-3 py-2 text-[12px]">
                  <span className="flex items-center gap-2">
                    <span className={`inline-block h-2 w-2 rounded-full ${
                      e.event === "redeemed" ? "bg-success" :
                      e.event === "accepted" ? "bg-brand" :
                      e.event === "dismissed" ? "bg-warning" :
                      "bg-muted-foreground/60"
                    }`} />
                    <span className="font-medium text-foreground">{e.event}</span>
                    <span className="text-muted-foreground">· {e.merchant_name ?? "—"}</span>
                    {e.city && <span className="text-muted-foreground">· {e.city}</span>}
                  </span>
                  <span className="text-muted-foreground">{new Date(e.occurred_at).toLocaleTimeString()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}