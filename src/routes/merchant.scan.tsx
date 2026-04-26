import { createFileRoute, Link, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import { getOfferByToken, redeemOffer, getRecentActivity } from "@/server/offers";
import { pushDebug } from "@/lib/debug-log";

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
  const [recent, setRecent] = useState<
    Array<{
      event: string;
      merchant_name: string | null;
      city: string | null;
      occurred_at: string;
      offer_id?: string | null;
      token?: string | null;
    }>
  >([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Auto-redeem opt-in: persisted per browser, requires explicit confirm step.
  const [autoRedeem, setAutoRedeem] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("citywallet:autoRedeem") === "1";
  });
  const [autoRedeemPrompt, setAutoRedeemPrompt] = useState<null | { token: string }>(null);

  function setAutoRedeemPersist(v: boolean) {
    setAutoRedeem(v);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("citywallet:autoRedeem", v ? "1" : "0");
    }
  }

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
    pushDebug({
      kind: "redeem",
      summary: `Lookup for token ${clean}`,
      inputs: { token: clean, outcome: "lookup-start" },
    });
    try {
      const r = await getOfferByToken({ data: { token: clean } });
      if (!r.offer) {
        setLookup({ state: "missing", reason: "Token not found." });
        pushDebug({
          kind: "redeem",
          summary: `Lookup failed — token not found`,
          inputs: { token: clean, outcome: "not-found" },
        });
      } else {
        setLookup({ state: "found", data: r.offer });
        pushDebug({
          kind: "redeem",
          summary: `Lookup ok — status=${r.offer.status}`,
          inputs: {
            token: clean,
            status: r.offer.status as string,
            merchant: r.offer.merchant_name as string,
            outcome: "lookup-ok",
          },
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Lookup failed.";
      setLookup({ state: "missing", reason: msg });
      pushDebug({
        kind: "redeem",
        summary: `Lookup threw`,
        inputs: { token: clean, outcome: "lookup-error", error: msg },
      });
    }
  }

  async function doRedeem() {
    if (lookup.state !== "found") {
      pushDebug({
        kind: "redeem",
        summary: "redeemOffer skipped — no looked-up offer",
        inputs: { outcome: "skipped", skippedReason: "no-lookup" },
      });
      return;
    }
    const status = lookup.data.status as string;
    if (status === "redeemed") {
      pushDebug({
        kind: "redeem",
        summary: "redeemOffer skipped — already redeemed",
        inputs: { token: lookup.data.token, status, outcome: "skipped", skippedReason: "already-redeemed" },
      });
      return;
    }
    setRedeeming(true);
    pushDebug({
      kind: "redeem",
      summary: `Calling redeemOffer for ${lookup.data.token}`,
      inputs: {
        token: lookup.data.token,
        merchant: lookup.data.merchant_name,
        status,
        outcome: "redeem-start",
      },
    });
    try {
      const res = await redeemOffer({ data: { token: lookup.data.token } });
      if (res.ok) {
        toast.success(`Redeemed for ${res.merchantName}`, {
          description: `−${(lookup.data.offer?.discountPct ?? 0)}% on ${lookup.data.offer?.itemName ?? lookup.data.offer?.headline ?? "item"}`,
        });
        pushDebug({
          kind: "redeem",
          summary: `redeemOffer ok — ${res.merchantName}`,
          inputs: {
            token: lookup.data.token,
            merchant: res.merchantName as string,
            status: "redeemed",
            outcome: "ok",
          },
        });
        // Re-fetch the row so the page shows the redeemed state
        await doLookup(lookup.data.token);
      } else {
        toast.error("Redeem failed", { description: res.error });
        pushDebug({
          kind: "redeem",
          summary: `redeemOffer failed — ${res.error}`,
          inputs: {
            token: lookup.data.token,
            outcome: "failed",
            error: res.error,
          },
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error("Redeem threw", { description: msg });
      pushDebug({
        kind: "redeem",
        summary: `redeemOffer threw`,
        inputs: { token: lookup.data.token, outcome: "exception", error: msg },
      });
    } finally {
      setRedeeming(false);
    }
  }

  // Auto-redeem on scan: only when (a) toggle is on, (b) token came from a
  // QR scan (search.token), and (c) status is still claimable. Always shows
  // a confirmation prompt before actually firing redeemOffer.
  useEffect(() => {
    if (!autoRedeem) return;
    if (lookup.state !== "found") return;
    if (!search.token) return; // only auto-prompt when arriving via QR
    const status = lookup.data.status as string;
    if (status === "redeemed") return;
    if (lookup.data.expires_at && new Date(lookup.data.expires_at).getTime() < Date.now()) return;
    setAutoRedeemPrompt({ token: lookup.data.token });
    pushDebug({
      kind: "redeem",
      summary: "Auto-redeem prompt shown",
      inputs: { token: lookup.data.token, status, outcome: "auto-prompt" },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookup.state, autoRedeem, search.token]);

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
              {/* Status banner — always visible above the CTA */}
              <div
                className={`mb-3 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-[12px] ${
                  isRedeemed
                    ? "border-success/40 bg-success/10 text-success"
                    : isExpired
                    ? "border-warning/40 bg-warning/10 text-warning"
                    : "border-brand/40 bg-brand-soft text-brand"
                }`}
              >
                <span className="font-semibold uppercase tracking-widest text-[10px]">
                  Status
                </span>
                <span className="font-semibold">
                  {isRedeemed ? "Redeemed" : isExpired ? "Expired" : status === "accepted" ? "Accepted — ready to redeem" : "Shown — ready to redeem"}
                </span>
                <span className="ml-auto font-mono text-[10px] opacity-80">
                  {lookup.data.token}
                </span>
              </div>

              {isRedeemed ? (
                <p className="text-sm text-success">
                  ✅ Already marked redeemed
                  {lookup.data.redeemed_at ? ` at ${new Date(lookup.data.redeemed_at).toLocaleTimeString()}` : ""}.
                </p>
              ) : isExpired ? (
                <p className="text-sm text-warning">⌛ Offer expired — do not honor.</p>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={redeeming}
                    onClick={doRedeem}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-success px-4 py-3 text-base font-semibold text-success-foreground shadow-elevated hover:opacity-95 active:scale-[0.98] disabled:opacity-60 sm:w-auto"
                  >
                    {redeeming ? "Redeeming…" : "✓ Redeem now"}
                  </button>
                  <p className="text-[11px] text-muted-foreground">
                    Tapping <span className="font-medium text-foreground">Redeem now</span> calls
                    the server, locks this token so it can&apos;t be reused, writes a{" "}
                    <span className="font-mono">redeemed</span> event to the activity feed, and
                    pushes a confirmation to the customer&apos;s wallet within seconds.
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5"
                      checked={autoRedeem}
                      onChange={(e) => setAutoRedeemPersist(e.target.checked)}
                    />
                    Auto-prompt to redeem when a QR scan opens this page
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Auto-redeem confirmation modal */}
        {autoRedeemPrompt && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 p-4 sm:items-center">
            <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-elevated">
              <p className="font-display text-lg font-semibold">Redeem this offer?</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Token <span className="font-mono text-foreground">{autoRedeemPrompt.token}</span> is
                ready. This will lock it permanently — only confirm if the customer is at the
                counter.
              </p>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    pushDebug({
                      kind: "redeem",
                      summary: "Auto-redeem cancelled by user",
                      inputs: { token: autoRedeemPrompt.token, outcome: "auto-cancelled" },
                    });
                    setAutoRedeemPrompt(null);
                  }}
                  className="rounded-md border border-border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setAutoRedeemPrompt(null);
                    await doRedeem();
                  }}
                  className="rounded-md bg-success px-3 py-2 text-sm font-semibold text-success-foreground hover:opacity-95"
                >
                  ✓ Confirm redeem
                </button>
              </div>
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
              {recent.map((e, i) => {
                const key = `${e.offer_id ?? "n"}-${e.event}-${e.occurred_at}-${i}`;
                const isOpen = expanded === key;
                const isDetail = e.event === "accepted" || e.event === "redeemed";
                return (
                  <li key={key} className="py-2 text-[12px]">
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : key)}
                      className="flex w-full items-center justify-between gap-3 text-left hover:opacity-80"
                      aria-expanded={isOpen}
                    >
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
                      <span className="flex items-center gap-2 text-muted-foreground">
                        <span>{new Date(e.occurred_at).toLocaleTimeString()}</span>
                        {isDetail && <span className="text-[9px]">{isOpen ? "▲" : "▼"}</span>}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="mt-1.5 ml-4 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 rounded-md bg-secondary/40 px-3 py-2 text-[11px] text-muted-foreground">
                        <span>Timestamp</span>
                        <span className="font-mono text-foreground">{new Date(e.occurred_at).toISOString()}</span>
                        <span>Recorded merchant</span>
                        <span className="font-mono text-foreground">{e.merchant_name ?? "—"}</span>
                        <span>Offer token</span>
                        <span className="font-mono text-foreground">{e.token ?? "—"}</span>
                        <span>Offer ID</span>
                        <span className="truncate font-mono text-foreground">{e.offer_id ?? "—"}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}