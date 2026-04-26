import { Link } from "@tanstack/react-router";
import { useHealthStatus, type ServiceStatus } from "@/hooks/use-health-status";
import { useState } from "react";

function StatusDot({ status }: { status: ServiceStatus | "unknown" }) {
  const cls =
    status === "ok"
      ? "bg-success"
      : status === "degraded"
      ? "bg-warning animate-pulse"
      : status === "down"
      ? "bg-destructive animate-pulse"
      : "bg-muted-foreground/60";
  return <span className={`inline-block h-2 w-2 rounded-full ${cls}`} aria-hidden="true" />;
}

function StatusIndicator() {
  const snap = useHealthStatus();
  const [open, setOpen] = useState(false);
  const overall = snap.status;

  // Hide entirely while we don't know yet, to avoid flashing "down" on first paint.
  if (overall === "unknown" && !snap.fetchedAt) return null;

  // When everything is OK, render only the small dot — keeps the header quiet.
  if (overall === "ok") {
    return (
      <div
        className="hidden items-center gap-1.5 rounded-full border border-border bg-background px-2 py-0.5 sm:flex"
        title="All services operational"
        aria-label="All services operational"
      >
        <StatusDot status="ok" />
        <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          ok
        </span>
      </div>
    );
  }

  const label =
    overall === "down" ? "Outage" : overall === "degraded" ? "Degraded" : "Status";

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-semibold uppercase tracking-widest transition ${
          overall === "down"
            ? "border-destructive/40 bg-destructive/10 text-destructive"
            : "border-warning/40 bg-warning/10 text-[oklch(0.45_0.16_75)]"
        }`}
      >
        <StatusDot status={overall} />
        <span>{label}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Service status detail"
          className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-border bg-card p-3 shadow-elevated"
        >
          <div className="flex items-baseline justify-between">
            <p className="font-display text-sm font-semibold">Service status</p>
            <button
              onClick={() => setOpen(false)}
              className="text-[11px] text-muted-foreground hover:text-foreground"
            >
              close
            </button>
          </div>
          <ul className="mt-2 space-y-1.5">
            {snap.checks.length === 0 && (
              <li className="text-[11px] text-muted-foreground">No checks reported.</li>
            )}
            {snap.checks.map((c) => (
              <li key={c.name} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <StatusDot status={c.status} />
                  <span className="font-medium capitalize">{c.name.replace(/-/g, " ")}</span>
                </span>
                <span className="truncate text-right text-muted-foreground">
                  {c.detail ?? `${c.latencyMs ?? "—"}ms`}
                </span>
              </li>
            ))}
          </ul>
          {snap.fetchedAt && (
            <p className="mt-2 text-[10px] text-muted-foreground">
              Updated {new Date(snap.fetchedAt).toLocaleTimeString()}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-border/60 bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link to="/" className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-brand text-brand-foreground shadow-elevated">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M3 7h18M3 12h18M3 17h12" strokeLinecap="round" />
            </svg>
          </span>
          <span className="truncate font-display text-base font-semibold tracking-tight sm:text-lg">City Wallet</span>
          <span className="ml-1 hidden rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-brand md:inline">MIT · DSV</span>
        </Link>
        <nav className="-mr-1 flex shrink-0 items-center gap-0.5 overflow-x-auto text-xs sm:gap-1 sm:text-sm">
          <Link to="/" activeOptions={{ exact: true }} className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Overview
          </Link>
          <Link to="/demo" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            <span className="sm:hidden">Demo</span>
            <span className="hidden sm:inline">Live demo</span>
          </Link>
          <Link to="/wallet" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Wallet
          </Link>
          <Link to="/merchant" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Merchant
          </Link>
          <Link to="/privacy" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Privacy
          </Link>
          <span className="ml-1 shrink-0">
            <StatusIndicator />
          </span>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-border/60 bg-background">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-6 py-8 text-sm text-muted-foreground sm:flex-row">
        <div>
          <p className="font-display font-semibold text-foreground">City Wallet</p>
          <p>MIT Hackathon · Powered by DSV-Gruppe (Deutscher Sparkassenverlag)</p>
        </div>
        <p>Privacy by design. On-device intent. EU GDPR compliant.</p>
      </div>
    </footer>
  );
}