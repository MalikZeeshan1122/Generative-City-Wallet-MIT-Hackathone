import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import {
  getWallet,
  removeFromWallet,
  clearWallet,
  subscribeStorage,
  type StoredOffer,
} from "@/lib/wallet-storage";

export const Route = createFileRoute("/wallet")({
  head: () => ({
    meta: [
      { title: "My wallet — City Wallet" },
      { name: "description", content: "Your saved local offers, ready to redeem." },
      { property: "og:title", content: "City Wallet — My saved offers" },
      { property: "og:description", content: "Saved AI-generated local offers, stored on your device." },
    ],
  }),
  component: WalletPage,
});

function WalletPage() {
  const [items, setItems] = useState<StoredOffer[]>([]);

  useEffect(() => {
    const refresh = () => setItems(getWallet());
    refresh();
    return subscribeStorage(refresh);
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">My wallet</p>
            <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
              Saved offers
            </h1>
            <p className="mt-2 max-w-xl text-sm text-muted-foreground">
              Offers you saved are stored only on this device. Show them to staff to redeem.
            </p>
          </div>
          {items.length > 0 && (
            <button
              onClick={() => {
                clearWallet();
                toast.success("Wallet cleared");
              }}
              className="inline-flex items-center gap-2 self-start rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary"
            >
              Clear wallet
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-dashed border-border bg-card p-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-2xl">👛</div>
            <h2 className="mt-3 font-display text-lg font-semibold">Your wallet is empty</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Save offers from the homepage and they'll appear here.
            </p>
            <Link
              to="/"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-gradient-brand px-4 py-2 text-sm font-medium text-brand-foreground shadow-elevated"
            >
              See live offers →
            </Link>
          </div>
        ) : (
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((it) => (
              <WalletCard key={it.id} item={it} onRemove={() => removeFromWallet(it.id)} />
            ))}
          </div>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function WalletCard({ item, onRemove }: { item: StoredOffer; onRemove: () => void }) {
  const o = item.offer;
  const claimed = item.claimedAt ? new Date(item.claimedAt) : new Date(item.generatedAt);
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-card">
      <div className="flex items-start justify-between">
        <div className="text-3xl" aria-hidden>{o.emoji || "✨"}</div>
        <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-semibold text-success">
          −{o.discountPct}%
        </span>
      </div>
      <h3 className="mt-3 font-display text-lg font-semibold leading-tight">{o.headline}</h3>
      <p className="mt-2 text-sm text-muted-foreground">{o.body}</p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">{item.merchant.name}</span>
        <span>· {item.merchant.category}</span>
        <span>· {item.merchant.distanceM}m</span>
        {item.city && <span>· {item.city}</span>}
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <div className="text-sm">
          <span className="font-display text-base font-semibold">€{o.priceAfter.toFixed(2)}</span>
          <span className="ml-2 text-xs text-muted-foreground line-through">€{o.priceBefore.toFixed(2)}</span>
        </div>
        <div className="flex items-center gap-2">
          {item.token ? (
            <Link
              to="/redeem/$token"
              params={{ token: item.token }}
              className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated active:scale-[0.98]"
            >
              Show QR →
            </Link>
          ) : (
            <button
              onClick={() => {
                toast.success(`Show this to staff at ${item.merchant.name}`);
              }}
              className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated"
            >
              Redeem
            </button>
          )}
          <button
            onClick={onRemove}
            className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary"
            aria-label="Remove from wallet"
          >
            Remove
          </button>
        </div>
      </div>
      <p className="mt-3 text-[10px] text-muted-foreground">
        Saved {claimed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
      </p>
    </div>
  );
}