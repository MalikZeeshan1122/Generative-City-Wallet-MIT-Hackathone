import { Link } from "@tanstack/react-router";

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
          <Link to="/merchant" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Merchant
          </Link>
          <Link to="/privacy" className="shrink-0 rounded-md px-2 py-1.5 text-muted-foreground transition hover:bg-secondary hover:text-foreground sm:px-3" activeProps={{ className: "bg-secondary text-foreground" }}>
            Privacy
          </Link>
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