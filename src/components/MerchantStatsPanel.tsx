import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { getMerchantStats, getRecentActivity } from "@/server/offers";

type Series = { hour: string; shown: number; accepted: number; redeemed: number };
type Stats = {
  windowHours: number;
  shown: number;
  accepted: number;
  dismissed: number;
  redeemed: number;
  acceptRate: number;
  redeemRate: number;
  revenue: number;
  series: Series[];
};
type Activity = {
  event: string;
  merchant_name: string | null;
  city: string | null;
  occurred_at: string;
  offer_id?: string | null;
  token?: string | null;
};

export function MerchantStatsPanel({ merchantName }: { merchantName?: string }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [windowHours, setWindowHours] = useState<number>(24);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Scope toggle: filtering by exact merchant name often hides activity when the
  // homepage generates offers under a geocoded merchant name that doesn't match
  // this dashboard's merchant. Default to "all" so redemptions are always visible.
  const [scope, setScope] = useState<"mine" | "all">(merchantName ? "all" : "all");
  const filterName = scope === "mine" ? merchantName : undefined;

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const [s, a] = await Promise.all([
          getMerchantStats({ data: { merchantName: filterName, sinceHours: windowHours } }),
          getRecentActivity({ data: { merchantName: filterName, limit: 10 } }),
        ]);
        if (!alive) return;
        setStats(s as never);
        setActivity(a.events as never);
      } catch {
        // silent — show empty state
      } finally {
        if (alive) setLoading(false);
      }
    };
    setLoading(true);
    refresh();
    const id = window.setInterval(refresh, 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [filterName, windowHours]);

  const peak = useMemo(() => {
    if (!stats) return 1;
    return Math.max(1, ...stats.series.map((s) => s.shown));
  }, [stats]);

  return (
    <section className="rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">
            Merchant dashboard · live
          </p>
          <h2 className="mt-1 font-display text-xl font-semibold tracking-tight">
            {scope === "mine" && merchantName ? merchantName : "All merchants"} — last {windowHours}h
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Aggregate accept · redeem rates and uplift, computed from real offer events.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {merchantName && (
            <div className="mr-1 inline-flex overflow-hidden rounded-md border border-border">
              <button
                onClick={() => setScope("mine")}
                className={`px-2.5 py-1 text-[11px] font-medium transition ${
                  scope === "mine" ? "bg-brand-soft text-brand" : "bg-background text-muted-foreground hover:bg-secondary"
                }`}
                title={`Only events for ${merchantName}`}
              >
                This merchant
              </button>
              <button
                onClick={() => setScope("all")}
                className={`border-l border-border px-2.5 py-1 text-[11px] font-medium transition ${
                  scope === "all" ? "bg-brand-soft text-brand" : "bg-background text-muted-foreground hover:bg-secondary"
                }`}
                title="Events across every merchant"
              >
                All merchants
              </button>
            </div>
          )}
          {[6, 24, 72].map((h) => (
            <button
              key={h}
              onClick={() => setWindowHours(h)}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                windowHours === h
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border bg-background text-muted-foreground hover:bg-secondary"
              }`}
            >
              {h}h
            </button>
          ))}
          <Link
            to="/merchant/scan"
            className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-secondary"
          >
            Open scanner →
          </Link>
        </div>
      </div>

      {/* Stats strip */}
      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Shown" value={stats?.shown ?? 0} loading={loading} />
        <Stat label="Accepted" value={stats?.accepted ?? 0} loading={loading} />
        <Stat label="Redeemed" value={stats?.redeemed ?? 0} loading={loading} tone="success" />
        <Stat
          label="Accept rate"
          value={stats ? `${Math.round(stats.acceptRate * 100)}%` : "—"}
          loading={loading}
        />
        <Stat
          label="Redeem rate"
          value={stats ? `${Math.round(stats.redeemRate * 100)}%` : "—"}
          loading={loading}
        />
        <Stat
          label="Revenue uplift"
          value={stats ? `€${stats.revenue.toFixed(2)}` : "—"}
          loading={loading}
          tone="brand"
        />
      </div>

      {/* Hourly bar chart */}
      <div className="mt-6">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Per-hour shown · accepted · redeemed
        </p>
        {(!stats || stats.series.length === 0) ? (
          <p className="mt-3 text-xs text-muted-foreground">
            No events in this window yet. Generate an offer from the homepage to populate.
          </p>
        ) : (
          <div className="mt-3 flex h-32 items-end gap-1 overflow-x-auto rounded-lg border border-border bg-secondary/30 p-2">
            {stats.series.map((s) => {
              const h = (n: number) => `${Math.max(2, Math.round((n / peak) * 100))}%`;
              const label = s.hour.slice(11, 13);
              return (
                <div key={s.hour} className="flex min-w-[24px] flex-col items-center">
                  <div className="flex h-full w-5 flex-col justify-end gap-[1px]">
                    <div className="w-full rounded-sm bg-success" style={{ height: h(s.redeemed) }} title={`Redeemed: ${s.redeemed}`} />
                    <div className="w-full rounded-sm bg-brand" style={{ height: h(s.accepted) }} title={`Accepted: ${s.accepted}`} />
                    <div className="w-full rounded-sm bg-muted-foreground/40" style={{ height: h(s.shown) }} title={`Shown: ${s.shown}`} />
                  </div>
                  <span className="mt-1 text-[9px] text-muted-foreground">{label}</span>
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
          <Legend swatch="bg-muted-foreground/40" label="Shown" />
          <Legend swatch="bg-brand" label="Accepted" />
          <Legend swatch="bg-success" label="Redeemed" />
        </div>
      </div>

      {/* Activity */}
      <div className="mt-6">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          Live activity
        </p>
        {activity.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">No activity yet.</p>
        ) : (
          <ul className="mt-2 divide-y divide-border">
            {activity.map((e, i) => {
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
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`inline-block h-2 w-2 shrink-0 rounded-full ${
                          e.event === "redeemed"
                            ? "bg-success"
                            : e.event === "accepted"
                            ? "bg-brand"
                            : e.event === "dismissed"
                            ? "bg-warning"
                            : "bg-muted-foreground/60"
                        }`}
                      />
                      <span className="font-medium text-foreground">{e.event}</span>
                      <span className="truncate text-muted-foreground">· {e.merchant_name ?? "—"}</span>
                      {e.city && <span className="hidden text-muted-foreground sm:inline">· {e.city}</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-2 text-muted-foreground">
                      <span>{new Date(e.occurred_at).toLocaleTimeString()}</span>
                      {isDetail && (
                        <span className="text-[9px]">{isOpen ? "▲" : "▼"}</span>
                      )}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="mt-1.5 ml-4 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 rounded-md bg-secondary/40 px-3 py-2 text-[11px] text-muted-foreground">
                      <span>Timestamp</span>
                      <span className="font-mono text-foreground">
                        {new Date(e.occurred_at).toISOString()}
                      </span>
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
    </section>
  );
}

function Stat({
  label,
  value,
  loading,
  tone,
}: {
  label: string;
  value: number | string;
  loading?: boolean;
  tone?: "success" | "brand";
}) {
  const toneCls = tone === "success" ? "text-success" : tone === "brand" ? "text-brand" : "text-foreground";
  return (
    <div className="rounded-xl border border-border bg-background p-3">
      <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</p>
      {loading ? (
        <div className="mt-1 h-5 w-12 animate-pulse rounded bg-secondary" />
      ) : (
        <p className={`mt-1 font-display text-lg font-semibold ${toneCls}`}>{value}</p>
      )}
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`inline-block h-2 w-2 rounded-sm ${swatch}`} />
      {label}
    </span>
  );
}