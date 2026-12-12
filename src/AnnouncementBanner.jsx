import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Megaphone,
  Sparkles,
  X,
} from "lucide-react";
import { useRouter } from "./router.jsx";
import { useUI } from "./context.jsx";
import "./styles/announcement-banner.css";

const DISMISS_PREFIX = "cosmicx_ann_dismissed_";
const REFETCH_INTERVAL_MS = 60_000;
const VALID_TYPES = new Set(["info", "success", "warning", "urgent", "christmas"]);

let sharedData = null;
let lastFetchAt = 0;
let inFlight = null;
const listeners = new Set();

function notifyListeners() {
  listeners.forEach((fn) => fn(sharedData));
}

async function fetchAnnouncement(force = false) {
  const now = Date.now();
  if (!force && inFlight) return inFlight;
  if (!force && lastFetchAt > 0 && now - lastFetchAt < REFETCH_INTERVAL_MS) {
    return sharedData;
  }

  inFlight = fetch("/announcement.json", { cache: "no-store" })
    .then((res) => (res.ok ? res.json() : null))
    .then((json) => {
      sharedData = json && typeof json === "object" ? json : null;
      lastFetchAt = Date.now();
      notifyListeners();
      return sharedData;
    })
    .catch(() => null)
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

function isPreviewMode() {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("preview_announcement") === "1";
}

function readDismissed(id) {
  if (!id || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`${DISMISS_PREFIX}${id}`) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(id) {
  if (!id || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${DISMISS_PREFIX}${id}`, "1");
  } catch {
    /* ignore storage quota/privacy restrictions */
  }
}

function VariantIcon({ type }) {
  if (type === "success") return <CheckCircle2 aria-hidden="true" />;
  if (type === "warning" || type === "urgent") return <AlertTriangle aria-hidden="true" />;
  if (type === "christmas") return <Sparkles aria-hidden="true" />;
  return <Megaphone aria-hidden="true" />;
}

const ANNOUNCEMENTS_ENABLED = false;

export function AnnouncementBanner({ standalone = false }) {
  if (!ANNOUNCEMENTS_ENABLED) return null;
  return <AnnouncementBannerInner standalone={standalone} />;
}

function AnnouncementBannerInner({ standalone = false }) {
  const { navigate } = useRouter();
  const ui = useUI();
  const lang = ui?.settings?.language === "en" ? "en" : "id";

  const [data, setData] = useState(sharedData);
  const [dismissedId, setDismissedId] = useState(null);

  useEffect(() => {
    listeners.add(setData);
    fetchAnnouncement(false);

    const onVisible = () => {
      if (!document.hidden) fetchAnnouncement(false);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      listeners.delete(setData);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const preview = isPreviewMode();
  const id = String(data?.id || "default");
  const title = (lang === "en" && data?.titleEn) || data?.title || "";
  const message = (lang === "en" && data?.messageEn) || data?.message || "";
  const badge = (lang === "en" && data?.badgeEn) || data?.badge || "";
  const ctaLabel = (lang === "en" && data?.ctaLabelEn) || data?.ctaLabel || "";
  const ctaUrl = String(data?.ctaUrl || "").trim();
  const dismissible = data?.dismissible !== false;
  const variant = VALID_TYPES.has(data?.type) ? data.type : "info";

  const isDismissed = !preview && (dismissedId === id || readDismissed(id));
  const visible = Boolean(data?.enabled === true && (title || message) && !isDismissed);

  if (!visible) return null;

  const handleDismiss = () => {
    writeDismissed(id);
    setDismissedId(id);
  };

  const isInternalCta = ctaUrl.startsWith("/");
  const handleCtaClick = (e) => {
    if (!isInternalCta) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    navigate(ctaUrl);
  };

  return (
    <div
      className={`cx-ann cx-ann--${variant} ${standalone ? "is-standalone" : ""}`.trim()}
      role="region"
      aria-label={badge || "Pengumuman"}
    >
      <div className="cx-ann-inner">
        {badge && (
          <span className="cx-ann-badge">
            <VariantIcon type={variant} />
            <span>{badge}</span>
          </span>
        )}

        <div className="cx-ann-text">
          {title && <span className="cx-ann-title">{title}</span>}
          {message && <span className="cx-ann-msg">{message}</span>}
        </div>

        {ctaLabel && ctaUrl && (
          <a
            href={ctaUrl}
            className="cx-ann-cta"
            onClick={handleCtaClick}
            target={isInternalCta ? undefined : "_blank"}
            rel={isInternalCta ? undefined : "noopener noreferrer"}
          >
            <span>{ctaLabel}</span>
            <ArrowRight aria-hidden="true" />
          </a>
        )}
      </div>

      {dismissible && (
        <button
          type="button"
          className="cx-ann-close"
          onClick={handleDismiss}
          aria-label="Close announcement"
        >
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
