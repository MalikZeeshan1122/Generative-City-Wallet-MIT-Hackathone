import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteHeader, SiteFooter } from "@/components/SiteHeader";
import {
  STUTTGART_DEFAULT,
  type CityContext,
  type GeneratedOffer,
  type MerchantRule,
  type NearbyMerchant,
} from "@/lib/context-types";
import { generateOffer } from "@/server/generate-offer";
import { fetchLiveContext } from "@/server/live-context";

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

type LocStatus = "idle" | "explaining" | "requesting" | "fetching" | "ready" | "denied" | "unavailable" | "error";

function Merchant() {
  const [goal, setGoal] = useState("Fill quiet lunch hour");
  const [maxDiscount, setMaxDiscount] = useState(20);
  const [item, setItem] = useState("Warm drinks & pastries");
  const [tone, setTone] = useState<"warm" | "playful" | "factual">("warm");
  const [active, setActive] = useState(true);

  // Live location + privacy state
  const [locStatus, setLocStatus] = useState<LocStatus>("idle");
  const [locError, setLocError] = useState<string>("");
  const [privacyMode, setPrivacyMode] = useState(true);
  const [radius, setRadius] = useState(400);
  const [ctx, setCtx] = useState<CityContext>(STUTTGART_DEFAULT);
  const [merchants, setMerchants] = useState<NearbyMerchant[]>([]);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string | null>(null);
  const [editingPlace, setEditingPlace] = useState(false);
  const [cityDraft, setCityDraft] = useState(STUTTGART_DEFAULT.city);
  const [localityDraft, setLocalityDraft] = useState("");
  const [offer, setOffer] = useState<GeneratedOffer | null>(null);
  const [offerSource, setOfferSource] = useState<string>("");
  const [offerLoading, setOfferLoading] = useState(false);

  const rule: MerchantRule = {
    goal,
    maxDiscountPct: maxDiscount,
    itemHint: item,
    toneHint: tone,
  };

  async function generateForContext(next: CityContext) {
    setOfferLoading(true);
    try {
      const res = await generateOffer({ data: { context: next, rule } });
      setOffer(res.offer);
      setOfferSource(res.source);
    } finally {
      setOfferLoading(false);
    }
  }

  useEffect(() => {
    // initial preview offer for the default Stuttgart context
    generateForContext(STUTTGART_DEFAULT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startLocation() {
    setLocError("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocStatus("unavailable");
      return;
    }
    setLocStatus("explaining");
  }

  function confirmLocation() {
    setLocStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setLocStatus("fetching");
        try {
          const res = await fetchLiveContext({
            data: { lat: latitude, lon: longitude, radiusM: radius, privacyMode },
          });
          // Note: lat/lon never stored in state when privacyMode = true (and we don't store it ever here).
          setCtx(res.context);
          setCityDraft(res.context.city);
          setLocalityDraft(res.context.locality ?? "");
          setMerchants(res.merchants);
          setSelectedMerchantId(res.merchants[0]?.id ?? null);
          setLocStatus("ready");
          await generateForContext(res.context);
        } catch (e: any) {
          setLocError(e?.message ?? "Could not fetch live context.");
          setLocStatus("error");
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) setLocStatus("denied");
        else {
          setLocError(err.message);
          setLocStatus("error");
        }
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60_000 }
    );
  }

  function cancelLocation() {
    setLocStatus("idle");
    setLocError("");
  }

  function pickMerchant(m: NearbyMerchant) {
    setSelectedMerchantId(m.id);
    const next: CityContext = {
      ...ctx,
      nearbyMerchant: {
        name: m.name,
        category: m.category,
        distanceM: m.distanceM,
        transactionDensity: m.transactionDensity,
        inventoryNote: ctx.nearbyMerchant.inventoryNote,
      },
    };
    setCtx(next);
    generateForContext(next);
  }

  function applyManualPlace() {
    const next: CityContext = { ...ctx, city: cityDraft || ctx.city, locality: localityDraft || undefined };
    setCtx(next);
    setEditingPlace(false);
    generateForContext(next);
  }

  const filteredMerchants = merchants.filter((m) => m.distanceM <= radius);

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <div className="flex items-end justify-between gap-6 flex-wrap">
          <div>
            <p className="font-display text-xs font-semibold uppercase tracking-widest text-brand">Merchant portal · S-Markt &amp; Mehrwert</p>
            <h1 className="mt-1 font-display text-4xl font-semibold tracking-tight">
              {ctx.nearbyMerchant.name}, {ctx.city}
            </h1>
            <p className="mt-1 text-muted-foreground">Set the rules. The AI writes the offers.</p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2 shadow-card">
            <div className={`h-2.5 w-2.5 rounded-full ${active ? "bg-success animate-pulse-ring" : "bg-muted-foreground"}`} />
            <span className="text-sm font-medium">{active ? "Live · generating" : "Paused"}</span>
            <button onClick={() => setActive(!active)} className="rounded-md border border-border px-2 py-1 text-xs">{active ? "Pause" : "Resume"}</button>
          </div>
        </div>

        {/* LIVE LOCATION + CONTEXT CARD */}
        <section className="mt-8 grid gap-6 lg:grid-cols-[1fr_1fr]">
          <LocationCard
            status={locStatus}
            privacyMode={privacyMode}
            setPrivacyMode={setPrivacyMode}
            radius={radius}
            setRadius={setRadius}
            error={locError}
            onStart={startLocation}
            onConfirm={confirmLocation}
            onCancel={cancelLocation}
          />
          <ContextCard
            ctx={ctx}
            editing={editingPlace}
            cityDraft={cityDraft}
            localityDraft={localityDraft}
            setCityDraft={setCityDraft}
            setLocalityDraft={setLocalityDraft}
            onEdit={() => setEditingPlace(true)}
            onApply={applyManualPlace}
            onCancel={() => {
              setEditingPlace(false);
              setCityDraft(ctx.city);
              setLocalityDraft(ctx.locality ?? "");
            }}
            isLive={locStatus === "ready"}
          />
        </section>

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

            <button
              onClick={() => generateForContext(ctx)}
              disabled={offerLoading}
              className="mt-6 w-full rounded-lg bg-gradient-brand py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated disabled:opacity-60"
            >
              {offerLoading ? "Regenerating…" : "Save & regenerate offer"}
            </button>
          </section>

          <section className="space-y-6">
            {/* LIVE GENERATED OFFER */}
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display text-lg font-semibold">Live offer for this context</h2>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {offerLoading ? "generating…" : offer ? `source: ${offerSource}` : "awaiting context"}
                </span>
              </div>
              {offer ? (
                <div className="mt-4 grid gap-4 md:grid-cols-[1fr_auto] items-start">
                  <div>
                    <div className="flex items-start gap-3">
                      <div className="text-3xl">{offer.emoji}</div>
                      <div>
                        <p className="font-display text-xl font-semibold leading-snug">{offer.headline}</p>
                        <p className="mt-1 text-sm text-muted-foreground">{offer.body}</p>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-success/15 px-2 py-0.5 font-semibold text-success">−{offer.discountPct}%</span>
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.itemName}</span>
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.tone}</span>
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">{offer.validForMinutes} min</span>
                      <span className="rounded-full border border-border bg-secondary/60 px-2 py-0.5">€{offer.priceBefore.toFixed(2)} → €{offer.priceAfter.toFixed(2)}</span>
                    </div>
                    <p className="mt-3 rounded-lg border border-dashed border-border bg-secondary/40 p-3 text-xs text-muted-foreground">
                      <span className="font-semibold uppercase tracking-widest text-brand">Why now · </span>{offer.reason}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-4 h-24 rounded-lg shimmer" />
              )}
            </div>

            {/* NEARBY MERCHANTS */}
            <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg font-semibold">Nearby merchants</h2>
                <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
                  {locStatus === "ready"
                    ? `${filteredMerchants.length} within ${radius}m walking distance`
                    : "Use live location to populate"}
                </span>
              </div>
              {locStatus !== "ready" ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  Tap <span className="font-medium text-foreground">Use live location</span> above to load real merchants near you (OpenStreetMap), filtered by walking distance.
                </p>
              ) : filteredMerchants.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  No merchants found within {radius}m. Try increasing the radius above.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-border">
                  {filteredMerchants.map((m) => (
                    <li key={m.id}>
                      <button
                        onClick={() => pickMerchant(m)}
                        className={`flex w-full items-center justify-between gap-4 py-3 text-left transition hover:bg-secondary/40 ${selectedMerchantId === m.id ? "bg-brand-soft/40" : ""}`}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">{m.name}</p>
                          <p className="text-xs text-muted-foreground capitalize">{m.category} · density {Math.round(m.transactionDensity * 100)}%</p>
                        </div>
                        <div className="flex items-center gap-3 text-xs">
                          <span className="rounded-full border border-border bg-background px-2 py-0.5">{m.distanceM}m</span>
                          {selectedMerchantId === m.id && (
                            <span className="rounded-full bg-brand px-2 py-0.5 font-semibold text-brand-foreground">selected</span>
                          )}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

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

/* === Live location card with step-by-step explainer === */

function LocationCard({
  status,
  privacyMode,
  setPrivacyMode,
  radius,
  setRadius,
  error,
  onStart,
  onConfirm,
  onCancel,
}: {
  status: LocStatus;
  privacyMode: boolean;
  setPrivacyMode: (b: boolean) => void;
  radius: number;
  setRadius: (n: number) => void;
  error: string;
  onStart: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Live location</h2>
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {status === "ready" ? "active" : status === "denied" ? "denied" : "off"}
        </span>
      </div>

      {/* Privacy toggle */}
      <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-background p-3">
        <input
          type="checkbox"
          checked={privacyMode}
          onChange={(e) => setPrivacyMode(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[oklch(0.55_0.22_262)]"
        />
        <div className="min-w-0">
          <p className="text-sm font-medium">Privacy mode {privacyMode ? "· on" : "· off"}</p>
          <p className="text-xs text-muted-foreground">
            Your coordinates are sent once to look up weather & nearby merchants, then discarded — never stored, never logged with your account.
          </p>
        </div>
      </label>

      {/* Radius */}
      <div className="mt-4">
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">Walking radius</span>
          <span className="font-medium">{radius}m</span>
        </div>
        <input
          type="range"
          min={100}
          max={1500}
          step={50}
          value={radius}
          onChange={(e) => setRadius(+e.target.value)}
          className="mt-1.5 w-full accent-[oklch(0.55_0.22_262)]"
        />
      </div>

      {/* States */}
      {status === "idle" && (
        <button
          onClick={onStart}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-brand px-3 py-2.5 text-sm font-semibold text-brand-foreground shadow-elevated"
        >
          📍 Use live location
        </button>
      )}

      {status === "explaining" && (
        <div className="mt-5 space-y-3 rounded-lg border border-brand/40 bg-brand-soft/40 p-4">
          <p className="font-display text-sm font-semibold">Before we ask your browser…</p>
          <ol className="space-y-2 text-xs text-foreground">
            <Step n={1}>Your browser will show a permission prompt. Tap <b>Allow</b>.</Step>
            <Step n={2}>We send the coordinates <em>once</em> to fetch weather + nearby cafés/restaurants.</Step>
            <Step n={3}>{privacyMode ? "Privacy mode on — coordinates are not stored anywhere." : "Coordinates may be cached for this session."}</Step>
            <Step n={4}>You can edit the detected place manually if it's wrong.</Step>
          </ol>
          <div className="flex gap-2">
            <button onClick={onConfirm} className="flex-1 rounded-lg bg-gradient-brand px-3 py-2 text-sm font-semibold text-brand-foreground">Continue</button>
            <button onClick={onCancel} className="rounded-lg border border-border px-3 py-2 text-sm">Cancel</button>
          </div>
        </div>
      )}

      {(status === "requesting" || status === "fetching") && (
        <div className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-background p-4 text-sm">
          <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />
          {status === "requesting" ? "Waiting for your browser permission…" : "Fetching weather, geocoding & nearby merchants…"}
        </div>
      )}

      {status === "ready" && (
        <div className="mt-5 rounded-lg border border-success/40 bg-success/10 p-4 text-sm">
          <p className="font-medium text-success">Location active · offer is live.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {privacyMode ? "Coordinates were used once and immediately discarded." : "Coordinates cached for this session."}
          </p>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Refresh location</button>
        </div>
      )}

      {status === "denied" && (
        <div className="mt-5 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Location permission denied.</p>
          <p className="mt-1 text-xs text-muted-foreground">No problem — you can:</p>
          <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground space-y-1">
            <li>Type your city &amp; neighborhood manually in the context card.</li>
            <li>Or re-enable location in your browser site settings, then retry.</li>
          </ul>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Try again</button>
        </div>
      )}

      {status === "unavailable" && (
        <div className="mt-5 rounded-lg border border-border bg-background p-4 text-sm">
          <p className="font-medium">Geolocation isn't supported in this browser.</p>
          <p className="mt-1 text-xs text-muted-foreground">Edit the context card manually to continue.</p>
        </div>
      )}

      {status === "error" && (
        <div className="mt-5 rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm">
          <p className="font-medium text-destructive">Couldn't fetch location.</p>
          <p className="mt-1 text-xs text-muted-foreground">{error || "Unknown error."}</p>
          <button onClick={onStart} className="mt-3 rounded-md border border-border bg-background px-3 py-1.5 text-xs">Retry</button>
        </div>
      )}
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[10px] font-bold text-brand-foreground">{n}</span>
      <span>{children}</span>
    </li>
  );
}

/* === Detected context card with manual override === */

function ContextCard({
  ctx,
  editing,
  cityDraft,
  localityDraft,
  setCityDraft,
  setLocalityDraft,
  onEdit,
  onApply,
  onCancel,
  isLive,
}: {
  ctx: CityContext;
  editing: boolean;
  cityDraft: string;
  localityDraft: string;
  setCityDraft: (v: string) => void;
  setLocalityDraft: (v: string) => void;
  onEdit: () => void;
  onApply: () => void;
  onCancel: () => void;
  isLive: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-lg font-semibold">Detected context</h2>
        <span className="text-[10px] uppercase tracking-widest text-muted-foreground">
          {isLive ? "live signals" : "demo signals"}
        </span>
      </div>

      {!editing ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Detected label="City" value={ctx.city} />
            <Detected label="Neighborhood" value={ctx.locality ?? "—"} />
            <Detected label="Weather" value={`${ctx.tempC}°C · ${ctx.condition}`} />
            <Detected label="When" value={`${ctx.weekday} ${String(ctx.hour).padStart(2, "0")}:00`} />
            <Detected label="Top merchant" value={ctx.nearbyMerchant.name} />
            <Detected label="Distance" value={`${ctx.nearbyMerchant.distanceM}m`} />
          </div>
          <button
            onClick={onEdit}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-xs"
          >
            ✎ Edit place manually
          </button>
          <p className="mt-2 text-[11px] text-muted-foreground">
            If the city or neighborhood looks wrong, fix it here — the AI will regenerate the offer using your correction.
          </p>
        </>
      ) : (
        <div className="mt-4 space-y-3">
          <Field label="City">
            <input
              value={cityDraft}
              onChange={(e) => setCityDraft(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              placeholder="e.g. Stuttgart"
            />
          </Field>
          <Field label="Neighborhood (optional)">
            <input
              value={localityDraft}
              onChange={(e) => setLocalityDraft(e.target.value)}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              placeholder="e.g. Mitte"
            />
          </Field>
          <div className="flex gap-2">
            <button onClick={onApply} className="flex-1 rounded-lg bg-gradient-brand px-3 py-2 text-sm font-semibold text-brand-foreground">Apply &amp; regenerate</button>
            <button onClick={onCancel} className="rounded-lg border border-border px-3 py-2 text-sm">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Detected({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <p className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</p>
      <p className="mt-1 truncate text-sm font-medium">{value}</p>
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