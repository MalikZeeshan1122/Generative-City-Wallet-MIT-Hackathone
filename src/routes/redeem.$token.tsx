import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode-svg";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import { getOfferByToken } from "@/server/offers";

export const Route = createFileRoute("/redeem/$token")({
  head: ({ params }) => ({
    meta: [
      { title: `Redeem · ${params.token} — City Wallet` },
      { name: "description", content: "Show this code to the merchant to redeem your offer." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RedeemPage,
});

type OfferRow = {
  id: string;
  token: string;
  merchant_name: string;
  merchant_category: string | null;
  merchant_distance_m: number | null;
  city: string | null;
  weather_temp_c: number | null;
  weather_condition: string | null;
  signals: Array<{ kind: string; label: string; detail: string }> | null;
  offer: {
    headline: string;
    body: string;
    discountPct: number;
    priceBefore: number;
    priceAfter: number;
    validForMinutes: number;
    emoji?: string;
    cta?: string;
  };
  status: string;
  generated_at: string;
  accepted_at: string | null;
  redeemed_at: string | null;
  expires_at: string | null;
};

function RedeemPage() {
  const { token } = useParams({ from: "/redeem/$token" });
  const [row, setRow] = useState<OfferRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getOfferByToken({ data: { token } })
      .then((r) => {
        if (!alive) return;
        if (!r.offer) {
          setErr("This redemption code does not exist or has been removed.");
          setRow(null);
        } else {
          setRow(r.offer as unknown as OfferRow);
        }
      })
      .catch((e) => {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : "Failed to load this offer.");
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [token]);

  // Poll every 4s so the page flips to "redeemed" once the merchant validates.
  useEffect(() => {
    if (!row || row.status === "redeemed") return;
    const id = window.setInterval(() => {
      getOfferByToken({ data: { token } })
        .then((r) => r.offer && setRow(r.offer as unknown as OfferRow))
        .catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, [token, row?.status]);

  // Tick every second for the countdown
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Build a stable verify URL pointing at /merchant/scan with the token in the path
  const verifyUrl = useMemo(() => {
    if (typeof window === "undefined") return "";
    return `${window.location.origin}/merchant/scan?token=${encodeURIComponent(token)}`;
  }, [token]);

  const qrSvg = useMemo(() => {
    if (!verifyUrl) return "";
    return new QRCode({
      content: verifyUrl,
      padding: 2,
      width: 256,
      height: 256,
      color: "#0f172a",
      background: "#ffffff",
      ecl: "M",
      join: true,
    }).svg();
  }, [verifyUrl]);

  const isExpired = !!(row?.expires_at && new Date(row.expires_at).getTime() < now);
  const isRedeemed = row?.status === "redeemed";

  const remainingMs = row?.expires_at
    ? Math.max(0, new Date(row.expires_at).getTime() - now)
    : 0;
  const mm = Math.floor(remainingMs / 60000);
  const ss = Math.floor((remainingMs % 60000) / 1000);

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Redeem</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
          Show this to the merchant
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Staff scans the QR code or types the token below. The offer locks the moment they confirm.
        </p>

        {loading && (
          <div className="mt-8 animate-pulse rounded-2xl border border-border bg-card p-8">
            <div className="mx-auto h-64 w-64 rounded-xl bg-secondary" />
          </div>
        )}

        {err && !loading && (
          <div className="mt-8 rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-sm text-destructive">
            <p className="font-semibold">Couldn't load this offer</p>
            <p className="mt-1">{err}</p>
            <Link to="/wallet" className="mt-4 inline-block rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary">
              ← Back to wallet
            </Link>
          </div>
        )}

        {row && (
          <div className="mt-8 overflow-hidden rounded-2xl border border-border bg-card shadow-elevated">
            <div className="flex items-start justify-between gap-4 border-b border-border bg-gradient-to-br from-card to-secondary/40 p-5">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-widest text-muted-foreground">{row.merchant_name}</p>
                <h2 className="mt-1 font-display text-xl font-semibold leading-tight">
                  {row.offer.emoji ? `${row.offer.emoji} ` : ""}{row.offer.headline}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{row.offer.body}</p>
              </div>
              <span className="shrink-0 rounded-full bg-success/15 px-3 py-1 text-sm font-semibold text-success">
                −{row.offer.discountPct}%
              </span>
            </div>

            <div className="flex flex-col items-center gap-3 p-6">
              {isRedeemed ? (
                <div className="w-full rounded-xl border border-success/40 bg-success/10 p-6 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success/20 text-2xl">✅</div>
                  <p className="mt-2 font-display text-lg font-semibold text-success">Redeemed</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Confirmed by {row.merchant_name}{row.redeemed_at ? ` at ${new Date(row.redeemed_at).toLocaleTimeString()}` : ""}.
                  </p>
                </div>
              ) : isExpired ? (
                <div className="w-full rounded-xl border border-warning/40 bg-warning/10 p-6 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-warning/20 text-2xl">⌛</div>
                  <p className="mt-2 font-display text-lg font-semibold text-warning">Expired</p>
                  <p className="mt-1 text-xs text-muted-foreground">This offer has timed out. Generate a new one from the homepage.</p>
                </div>
              ) : (
                <>
                  <div
                    className="rounded-xl border border-border bg-white p-3"
                    aria-label="QR code to redeem this offer"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                  <div className="text-center">
                    <p className="font-mono text-2xl font-semibold tracking-[0.3em] text-foreground">{row.token}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">Read this code to staff if scanning fails</p>
                  </div>
                  {row.expires_at && (
                    <p className="text-[11px] text-muted-foreground">
                      Valid for{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}
                      </span>
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-secondary/30 px-5 py-3 text-[11px] text-muted-foreground">
              <span>
                <span className="font-medium text-foreground">€{row.offer.priceAfter.toFixed(2)}</span>{" "}
                <span className="line-through">€{row.offer.priceBefore.toFixed(2)}</span>
              </span>
              <span>{row.city ?? ""}{row.weather_temp_c !== null ? ` · ${row.weather_temp_c}°C ${row.weather_condition ?? ""}` : ""}</span>
            </div>

            {row.signals && row.signals.length > 0 && (
              <div className="border-t border-border bg-card px-5 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  Why this offer was triggered
                </p>
                <ul className="mt-1.5 flex flex-wrap gap-1.5">
                  {row.signals.map((s, i) => (
                    <li key={i} className="rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-foreground" title={s.detail}>
                      {s.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-wrap gap-2 text-xs">
          <Link to="/wallet" className="rounded-md border border-border bg-card px-3 py-1.5 font-medium text-foreground hover:bg-secondary">
            ← Back to wallet
          </Link>
          <Link to="/" className="rounded-md border border-border bg-card px-3 py-1.5 font-medium text-foreground hover:bg-secondary">
            Home
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}