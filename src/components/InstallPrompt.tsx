import { useEffect, useState } from "react";

type Platform = "ios" | "android" | "desktop" | "unknown";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

const DISMISS_KEY = "city-wallet:install-dismissed-at";
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent || "";
  // iPadOS 13+ identifies as Mac, but is touch-capable.
  const iPadOS =
    navigator.platform === "MacIntel" &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1;
  if (/iPhone|iPad|iPod/i.test(ua) || iPadOS) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Mobi|Tablet/i.test(ua)) return "unknown";
  return "desktop";
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  // iOS reports navigator.standalone; everyone else uses display-mode media query.
  const iosStandalone = (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  const dm = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  return iosStandalone || dm;
}

function isManifestPresent(): boolean {
  if (typeof document === "undefined") return false;
  return !!document.querySelector('link[rel="manifest"]');
}

function recentlyDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const ts = window.localStorage.getItem(DISMISS_KEY);
    if (!ts) return false;
    return Date.now() - Number(ts) < DISMISS_TTL_MS;
  } catch {
    return false;
  }
}

export function InstallPrompt() {
  const [platform, setPlatform] = useState<Platform>("unknown");
  const [open, setOpen] = useState(false);
  const [bipEvent, setBipEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosSheet, setShowIosSheet] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (isStandalone()) return;
    if (!isManifestPresent()) return;
    if (recentlyDismissed()) return;

    const p = detectPlatform();
    setPlatform(p);

    // Android (and desktop Chrome): listen for the install prompt event.
    const onBip = (e: Event) => {
      e.preventDefault();
      setBipEvent(e as BeforeInstallPromptEvent);
      setOpen(true);
    };
    window.addEventListener("beforeinstallprompt", onBip);

    // iOS: there's no event — show after a short delay so we don't interrupt first paint.
    let iosTimer: ReturnType<typeof setTimeout> | null = null;
    if (p === "ios") {
      iosTimer = setTimeout(() => setOpen(true), 4000);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      if (iosTimer) clearTimeout(iosTimer);
    };
  }, []);

  function dismiss() {
    setOpen(false);
    setShowIosSheet(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  }

  async function handleInstall() {
    if (platform === "ios") {
      setShowIosSheet(true);
      return;
    }
    if (bipEvent) {
      try {
        await bipEvent.prompt();
        const choice = await bipEvent.userChoice;
        if (choice.outcome === "accepted") {
          setOpen(false);
        } else {
          dismiss();
        }
      } catch {
        dismiss();
      }
      setBipEvent(null);
    }
  }

  if (!open) return null;
  // On non-iOS / non-Android we only show if the browser actively offered an install.
  if (platform !== "ios" && platform !== "android" && !bipEvent) return null;

  return (
    <>
      <div
        role="dialog"
        aria-labelledby="install-cta-title"
        className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl border border-border bg-card p-4 shadow-elevated sm:inset-x-auto sm:right-4"
      >
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-brand text-brand-foreground shadow-elevated">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <p id="install-cta-title" className="font-display text-sm font-semibold">
              Install City Wallet
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {platform === "ios"
                ? "Add to your home screen for instant offers — no app store required."
                : platform === "android"
                ? "Install the app for full-screen offers and faster launch."
                : "Install for a faster, full-screen experience."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={handleInstall}
                className="rounded-md bg-gradient-brand px-3 py-1.5 text-xs font-semibold text-brand-foreground shadow-elevated"
              >
                {platform === "ios" ? "Show me how" : "Install"}
              </button>
              <button
                onClick={dismiss}
                className="rounded-md border border-border bg-background px-3 py-1.5 text-xs"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      </div>

      {showIosSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ios-install-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/40 px-3 pb-3 sm:items-center sm:pb-0"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowIosSheet(false);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-elevated">
            <p id="ios-install-title" className="font-display text-base font-semibold">
              Add to Home Screen
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              iOS doesn't allow apps to install themselves — here's the 3-tap version.
            </p>
            <ol className="mt-4 space-y-3 text-sm">
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-brand-foreground">
                  1
                </span>
                <span>
                  Tap the <b>Share</b> button{" "}
                  <span aria-hidden className="inline-block">
                    <svg viewBox="0 0 24 24" className="inline h-4 w-4 align-text-bottom" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 16V4m0 0l-4 4m4-4l4 4M5 20h14" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>{" "}
                  in Safari's bottom toolbar.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-brand-foreground">
                  2
                </span>
                <span>
                  Scroll and tap <b>Add to Home Screen</b>.
                </span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-brand-foreground">
                  3
                </span>
                <span>
                  Tap <b>Add</b> in the top right — City Wallet now lives next to your other apps.
                </span>
              </li>
            </ol>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={dismiss} className="rounded-md border border-border bg-background px-3 py-1.5 text-xs">
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}