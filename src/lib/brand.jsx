import { useState, useEffect, useRef, useId, useSyncExternalStore } from "react";
import { hashStr } from "./utils.js";
import { Api } from "./api.js";
import CosmicLoader from "./CosmicLoader.jsx";
import { isThumbLoaded } from "./imagePreload.js";

export const TENDRIL_PATH =
  "M17.15,16.06 C17.4,16.09 17.75,16.25 17.86,16.33 C18.07,16.51 18.26,16.72 18.41,16.98 " +
  "C18.54,17.27 18.62,17.58 18.66,17.92 C18.66,18.27 18.61,18.63 18.5,19 " +
  "C18.35,19.36 18.13,19.71 17.86,20.04 C17.55,20.35 17.19,20.62 16.78,20.85 " +
  "C16.33,21.04 15.86,21.18 15.34,21.25 C14.82,21.27 14.28,21.23 13.74,21.1 " +
  "C13.19,20.93 12.67,20.68 12.17,20.35 C11.7,19.98 11.27,19.53 10.9,19.02 " +
  "C10.57,18.47 10.31,17.87 10.13,17.22 C10.01,16.55 9.99,15.86 10.06,15.15 " +
  "C10.19,14.44 10.43,13.75 10.76,13.07 C11.16,12.42 11.65,11.82 12.23,11.27 " +
  "C12.87,10.77 13.58,10.35 14.35,10.02 C15.17,9.75 16.02,9.59 16.91,9.54 " +
  "C17.81,9.56 18.7,9.71 19.59,9.97 C20.47,10.31 21.29,10.77 22.07,11.34 " +
  "C22.79,11.98 23.43,12.72 23.98,13.55 C24.46,14.43 24.82,15.38 25.05,16.38 " +
  "C25.2,17.41 25.2,18.45 25.07,19.51 C24.83,20.57 24.46,21.59 23.94,22.57 " +
  "C23.34,23.52 22.6,24.38 21.74,25.16 C20.81,25.87 19.79,26.45 18.67,26.91 " +
  "C17.51,27.27 16.31,27.49 15.06,27.55 C13.8,27.5 12.56,27.29 11.33,26.91 " +
  "C10.12,26.43 8.99,25.8 7.94,25.01 C6.95,24.13 6.08,23.13 5.34,22.01 " +
  "C4.69,20.81 4.21,19.55 3.9,18.2 C3.71,16.83 3.7,15.44 3.87,14.04";

export const HALLOWEEN_BASE = "/halloween";
export const HALLOWEEN_COVER_COUNT = 8;

function subscribeTheme(cb) {
  if (typeof MutationObserver === "undefined") return () => {};
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => mo.disconnect();
}
const getTheme = () => (typeof document === "undefined" ? "" : document.documentElement.dataset.theme || "");
export function useThemeName() {
  return useSyncExternalStore(subscribeTheme, getTheme, () => "");
}
export function useIsHalloween() {
  return useThemeName() === "halloween";
}

export const STAR_PATH =
  "M16 2 C16 10 10 16 2 16 C10 16 16 22 16 30 C16 22 22 16 30 16 C22 16 16 10 16 2 Z";

export const LOGO_STAR_PATH = "M50 2 C53.5 29 71 46.5 98 50 C71 53.5 53.5 71 50 98 C46.5 71 29 53.5 2 50 C29 46.5 46.5 29 50 2 Z";
export const LOGO_CUT_PATH = "M50 34 C51.4 43.4 56.6 48.6 66 50 C56.6 51.4 51.4 56.6 50 66 C48.6 56.6 43.4 51.4 34 50 C43.4 48.6 48.6 43.4 50 34 Z";

export function CosmicLogoMark({ size = 40, color = "currentColor", gradient = false, className = "" }) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" className={className} aria-hidden="true" focusable="false" style={{ display: "block", flexShrink: 0, overflow: "visible" }}>
      {gradient && (
        <defs>
          <linearGradient id={`${uid}g`} x1="12%" y1="8%" x2="88%" y2="94%">
            <stop offset="0" stopColor="#6b5d4c" /><stop offset=".38" stopColor="#1f1a15" /><stop offset="1" stopColor="#0d0b09" />
          </linearGradient>
          <radialGradient id={`${uid}s`} cx="30%" cy="42%" r="34%">
            <stop offset="0" stopColor="#f3dfb8" stopOpacity=".85" /><stop offset="1" stopColor="#f3dfb8" stopOpacity="0" />
          </radialGradient>
        </defs>
      )}
      <path d={`${LOGO_STAR_PATH} ${LOGO_CUT_PATH}`} fillRule="evenodd" fill={gradient ? `url(#${uid}g)` : color} />
      {gradient && <path d={`${LOGO_STAR_PATH} ${LOGO_CUT_PATH}`} fillRule="evenodd" fill={`url(#${uid}s)`} />}
    </svg>
  );
}

export function StarMark({ size = 22, color = "currentColor", className = "", logo = false }) {
  const halloween = useIsHalloween();
  if (halloween) {
    const src = logo ? `${HALLOWEEN_BASE}/logo-mark-96.png` : `${HALLOWEEN_BASE}/decor/ghost.png`;
    const px = logo ? Math.round(size * 1.25) : size;
    return (
      <img src={src} width={px} height={px} alt="" aria-hidden="true" draggable="false" className={className}
        style={{ display: "block", objectFit: "contain", opacity: logo ? 1 : 0.7, flexShrink: 0 }} />
    );
  }
  if (logo) return <CosmicLogoMark size={Math.round(size * 1.15)} color={color} className={className} />;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <path d={STAR_PATH} fill={color} />
    </svg>
  );
}

export function TendrilSpinner({ size = 28, color = "currentColor" }) {
  return <CosmicLoader size={size} color={color} />;
}

export const COSMICX_LOGO_SRC = "/brand/cosmicx-logo.png";

// Logo resmi cosmicx (PNG transparan dipakai sebagai mask, jadi warnanya ikut tema lewat `color`).
export function CosmicxLogo({ size = 34, color, className = "", animated = false }) {
  return (
    <span
      className={`cx-logo ${animated ? "is-animated" : ""} ${className}`.trim()}
      aria-hidden="true"
      style={{ width: Math.round(size * 1.26), height: size, ...(color ? { color } : null) }}
    />
  );
}

export function AnimatedLogo({ size = 34, color = "var(--ink)", className = "" }) {
  return <CosmicxLogo size={size} color={color} className={className} animated />;
}

export function StarLoader({ size = 48, color = "var(--accent-strong)", label }) {
  return <CosmicLoader size={size} color={color} label={label} />;
}

const DUOTONES = [
  ["#2E2E2E", "#B8B8B8"], ["#242424", "#9C9C9C"], ["#363636", "#C7C7C7"],
  ["#2A2A2A", "#D6D6D6"], ["#202020", "#A6A6A6"], ["#333333", "#BEBEBE"],
  ["#272727", "#AEAEAE"],
];

export function CoverArt({ seed, size = 160, radius = 14, style = {} }) {
  const halloween = useIsHalloween();
  const h = hashStr(String(seed));
  if (halloween) {
    const n = (h % HALLOWEEN_COVER_COUNT) + 1;
    return (
      <img src={`${HALLOWEEN_BASE}/covers/cover-${n}.jpg`} width={size} height={size} alt="" aria-hidden="true" draggable="false"
        loading="lazy" decoding="async" style={{ borderRadius: radius, objectFit: "cover", display: "block", ...style }} />
    );
  }
  const [bg, fg] = DUOTONES[h % DUOTONES.length];
  const variant = h % 4;
  const rot = (h % 7) * 11 - 33;
  const scale = 0.82 + ((h >> 3) % 5) * 0.09;
  const tx = 16 + ((h >> 6) % 5) * 3;
  const ty = 15 + ((h >> 9) % 5) * 3;

  return (
    <svg width={size} height={size} viewBox="0 0 32 32" style={{ borderRadius: radius, display: "block", ...style }} aria-hidden="true" focusable="false">
      <rect width="32" height="32" fill={bg} />
      {variant === 0 && (
        <g transform={`translate(${tx},${ty}) rotate(${rot}) scale(${scale})`} transformOrigin="16 16">
          <path d={STAR_PATH} fill={fg} opacity="0.92" transform="translate(-16,-16)" />
        </g>
      )}
      {variant === 1 && (
        <g stroke={fg} strokeWidth="1.4" fill="none" opacity="0.85">
          <path d={TENDRIL_PATH} transform={`rotate(${rot} 16 16) scale(${scale})`} transformOrigin="16 16" />
        </g>
      )}
      {variant === 2 && (
        <g fill={fg} opacity="0.9">
          <g transform={`translate(${tx - 9},${ty - 6}) rotate(${rot}) scale(${scale * 0.6})`} transformOrigin="16 16">
            <path d={STAR_PATH} transform="translate(-16,-16)" />
          </g>
          <g transform={`translate(${tx + 6},${ty + 7}) rotate(${rot + 40}) scale(${scale * 0.42})`} transformOrigin="16 16">
            <path d={STAR_PATH} transform="translate(-16,-16)" />
          </g>
        </g>
      )}
      {variant === 3 && (
        <g stroke={fg} strokeWidth="2.4" strokeLinecap="round" opacity="0.8">
          <path d={`M-4,${8 + (h % 6)} C10,${2 + (h % 8)} 22,${20 - (h % 8)} 36,${10 + (h % 6)}`} fill="none" />
          <path d={`M-4,${20 + (h % 5)} C10,${26 - (h % 6)} 22,${8 + (h % 6)} 36,${22 - (h % 5)}`} fill="none" opacity="0.5" />
        </g>
      )}
    </svg>
  );
}

const THUMB_BUCKETS = [128, 256, 384, 512, 720];

export function sizedThumb(src, px = 256) {
  if (!src || typeof src !== "string") return src;
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const want = Math.max(120, Math.round((px || 256) * dpr));
  if (/googleusercontent\.com|ggpht\.com/i.test(src)) {
    const target = Math.min(1200, Math.max(want, 320));
    return src.replace(/=w\d+-h\d+([^&?\s]*)$/, (_, tail) => `=w${target}-h${target}${tail || ""}`);
  }
  const m = src.match(/^(.*\/vi\/[\w-]{11})(?:\?(.*))?$/);
  if (!m) return src;
  const w = THUMB_BUCKETS.find((b) => b >= want) || THUMB_BUCKETS[THUMB_BUCKETS.length - 1];
  const params = new URLSearchParams(m[2] || "");
  params.set("w", String(w));
  return `${m[1]}?${params.toString()}`;
}

export function SmartCover({ src, seed, size = 160, radius = 14, style = {}, alt = "", priority = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  if (!src || failed) return <CoverArt seed={seed} size={size} radius={radius} style={style} />;
  const url = sizedThumb(src, size);
  // Sudah dipreload (mis. sampul Now Playing yang disiapkan saat lagu mulai) -> jangan di-lazy-load.
  const eager = priority || isThumbLoaded(url);
  return (
    <img
      src={url} alt={alt} width={size} height={size} loading={eager ? "eager" : "lazy"} decoding="async"
      style={{ borderRadius: radius, objectFit: "cover", display: "block", background: "var(--bg-elev-2)", ...style }}
      onError={() => setFailed(true)}
    />
  );
}

const ARTWORK_CACHE_KEY = "cosmicx_cache_artwork_v2";
const ARTWORK_CACHE_TTL = 1000 * 60 * 60 * 12;

const artworkMemCache = new Map();
const artworkInFlight = new Map();

function loadPersistedArtwork() {
  if (typeof sessionStorage === "undefined") return;
  try {
    const raw = sessionStorage.getItem(ARTWORK_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    for (const [key, entry] of Object.entries(parsed)) {
      if (entry && entry.at && now - entry.at < ARTWORK_CACHE_TTL) {
        artworkMemCache.set(key, entry.data);
      }
    }
  } catch {  }
}
loadPersistedArtwork();

let persistTimer = null;
function persistArtworkCache() {
  if (typeof sessionStorage === "undefined") return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const now = Date.now();
      const out = {};

      const entries = [...artworkMemCache.entries()].slice(-60);
      for (const [key, data] of entries) out[key] = { at: now, data };
      sessionStorage.setItem(ARTWORK_CACHE_KEY, JSON.stringify(out));
    } catch {  }
  }, 800);
}

function artworkKey(song, artist) {
  return `${song}::${artist || ""}`.toLowerCase();
}

function requestArtwork(song, artist, forceReload, reloadToken) {
  const key = artworkKey(song, artist);
  const inFlightKey = forceReload ? `${key}::reload:${reloadToken}` : key;
  let pending = artworkInFlight.get(inFlightKey);
  if (!pending) {
    pending = Api.animatedArtwork(song, artist, forceReload).finally(() => {
      artworkInFlight.delete(inFlightKey);
    });
    artworkInFlight.set(inFlightKey, pending);
  }
  return pending;
}

function pickVideoSrc(artwork) {
  if (!artwork) return null;

  const animated = artwork.animated || null;
  const video = artwork.video || null;
  if (video) return video;
  if (animated && /\.m3u8(\?|$)/i.test(animated)) return animated;
  return video || animated;
}

export function prefetchAnimatedArtwork(song, artist) {
  if (!song) return;
  const key = artworkKey(song, artist);
  if (artworkMemCache.has(key) || artworkInFlight.has(key)) return;
  requestArtwork(song, artist, false, 0)
    .then((data) => {
      if (!data) return;
      artworkMemCache.set(key, data);
      persistArtworkCache();
      const src = pickVideoSrc(data);

      if (src && typeof document !== "undefined" && !/\.m3u8(\?|$)/i.test(src)) {
        const link = document.createElement("link");
        link.rel = "prefetch";
        link.as = "video";
        link.href = src;
        document.head.appendChild(link);
        setTimeout(() => link.remove(), 30000);
      }
    })
    .catch(() => {});
}

const supportsNativeHls = () => {
  if (typeof document === "undefined") return false;
  try {
    const v = document.createElement("video");
    if (!v.canPlayType) return false;
    return v.canPlayType("application/vnd.apple.mpegurl") === "probably";
  } catch { return false; }
};
let hlsModulePromise = null;
function loadHlsJs() {
  if (!hlsModulePromise) {
    hlsModulePromise = import("hls.js").then((m) => m.default || m);
  }
  return hlsModulePromise;
}

// Dipanggil saat halaman artis dibuka, paralel dengan fetch data artis. Tanpa
// ini modul hls.js (~186 KB gzip) baru diunduh setelah manifest tiba, jadi
// waktu itu ditambahkan ke waktu frame pertama. Preconnect ke host video juga
// memangkas DNS+TLS sebelum segmen pertama diminta.
export function preloadHls() {
  if (typeof document === "undefined") return;
  try {
    if (!document.getElementById("cosmicx-hls-preconnect")) {
      const l = document.createElement("link");
      l.id = "cosmicx-hls-preconnect";
      l.rel = "preconnect";
      l.href = "https://mvod.itunes.apple.com";
      l.crossOrigin = "";
      document.head.appendChild(l);
    }
  } catch { /* preconnect opsional */ }
  loadHlsJs().catch(() => {});
}

export function useHlsSource(videoEl, src, isM3u8, onError) {
  // onError dibuat ulang tiap render; lewat ref supaya efek ini TIDAK jalan ulang (yang me-reset video / membuat ulang Hls).
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  useEffect(() => {
    if (!videoEl || !src) return undefined;
    if (!isM3u8 || supportsNativeHls()) {
      videoEl.src = src;
      videoEl.load();
      return () => { videoEl.removeAttribute("src"); videoEl.load(); };
    }

    let hls;
    let cancelled = false;
    loadHlsJs().then((Hls) => {
      if (cancelled) return;
      if (!Hls.isSupported()) {
        videoEl.src = src; videoEl.load(); return;
      }
      hls = new Hls({
        maxBufferLength: 18,
        maxMaxBufferLength: 36,
        backBufferLength: 24,
        lowLatencyMode: false,
        startFragPrefetch: true,
        // Thumbnail animasi cukup ~486 px. Dulu ABR diberi estimasi 100 Mbps
        // dan capLevelToPlayerSize=false sehingga langsung mengambil 1080 —
        // tersendat di jaringan lemah. Mulai kecil, biarkan ABR naik.
        capLevelToPlayerSize: true,
        abrEwmaDefaultEstimate: 1200000,
      });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        const levels = hls.levels || [];
        if (!levels.length) return;
        const isAvc = (l) => {
          const c = String(l?.videoCodec || l?.attrs?.CODECS || "").toLowerCase();
          if (!c) return true;
          return c.includes("avc1") && !c.includes("dvh1") && !c.includes("hvc1") && !c.includes("hev1");
        };
        // Mulai dari level AVC paling kecil; currentLevel tetap -1 supaya ABR
        // boleh menaikkan kualitas kalau buffer & bandwidth memungkinkan.
        let start = 0;
        let bestScore = Infinity;
        levels.forEach((l, i) => {
          const score = (isAvc(l) ? 0 : 1000000) + (l.bitrate || 0);
          if (score < bestScore) { bestScore = score; start = i; }
        });
        hls.startLevel = start;
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data?.fatal) onErrorRef.current?.(data);
      });
      hls.loadSource(src);
      hls.attachMedia(videoEl);
    }).catch(() => {
      if (!cancelled) { videoEl.src = src; videoEl.load(); }
    });

    return () => { cancelled = true; hls?.destroy(); };
  }, [videoEl, src, isM3u8]);
}

function useAnimatedArtwork(song, artist, enabled, reloadToken = 0, onReloadResult) {
  const [artwork, setArtwork] = useState(null);
  const [status, setStatus] = useState("idle");
  const lastAppliedReload = useRef(reloadToken);
  const onReloadResultRef = useRef(onReloadResult);
  onReloadResultRef.current = onReloadResult;

  useEffect(() => {
    const forceReload = reloadToken !== lastAppliedReload.current;
    lastAppliedReload.current = reloadToken;

    if (!enabled || !song) {
      setArtwork(null);
      setStatus("idle");
      if (forceReload) onReloadResultRef.current?.("error");
      return undefined;
    }

    const key = artworkKey(song, artist);
    if (forceReload) artworkMemCache.delete(key);
    const hit = !forceReload ? artworkMemCache.get(key) : null;
    if (hit) {
      setArtwork(hit);
      setStatus(hit.video || hit.animated ? "found" : "notfound");
      return undefined;
    }

    setArtwork(null);
    setStatus("loading");

    let alive = true;
    requestArtwork(song, artist, forceReload, reloadToken)
      .then((data) => {
        const hasAnimation = !!(data && (data.video || data.animated));
        if (data) {
          artworkMemCache.set(key, data);
          persistArtworkCache();
          if (alive) setArtwork(data);
        }
        if (alive) setStatus(hasAnimation ? "found" : "notfound");
        if (forceReload) onReloadResultRef.current?.(hasAnimation ? "success" : "not_found");
      })
      .catch((err) => {
        if (alive) setStatus("error");
        if (forceReload) onReloadResultRef.current?.(err?.status === 429 ? "rate_limited" : "error");
      });
    return () => { alive = false; };
  }, [song, artist, enabled, reloadToken]);
  return { artwork, status };
}
export function AnimatedCover({
  src, seed, size = 160, radius = 14, style = {}, alt = "",
  song, artist, animated = false, reduceMotion = false, onColor, reloadToken = 0, onReloadResult,
  active = true, still = false,
}) {
  const [videoReady, setVideoReady] = useState(false);
  const [videoEl, setVideoEl] = useState(null);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [useAltSource, setUseAltSource] = useState(false);
  const [errorDetail, setErrorDetail] = useState("");
  const [showErrorDetail, setShowErrorDetail] = useState(false);
  const needArtwork = (animated && !reduceMotion) || !src;
  // still: tampilkan gambar saja (video tidak di-mount, decoder bebas). Metadata artwork tetap diambil
  // supaya warna dominan server tetap tersedia dan video cepat kembali saat still dimatikan.
  const wantVideo = animated && !reduceMotion && !still;
  const { artwork, status } = useAnimatedArtwork(song, artist, needArtwork, reloadToken, onReloadResult);
  const onColorRef = useRef(onColor);
  onColorRef.current = onColor;

  useEffect(() => { setUseAltSource(false); }, [artwork]);

  const primarySrc = wantVideo ? pickVideoSrc(artwork) : null;
  const altSrc = wantVideo
    ? (primarySrc === artwork?.video ? artwork?.animated : artwork?.video) || null
    : null;
  const videoSrc = useAltSource && altSrc ? altSrc : primarySrc;
  const isM3u8 = !!videoSrc && /\.m3u8(\?|$)/i.test(videoSrc);
  const coverSrc = src || artwork?.static || null;
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => { setVideoReady(false); setPlaybackFailed(false); setErrorDetail(""); setShowErrorDetail(false); }, [videoSrc]);
  useEffect(() => {
    if (artwork?.color?.css) onColorRef.current?.(artwork.color.css);
  }, [artwork?.color?.css]);

  const handleHlsFatalError = (data) => {
    if (!useAltSource && altSrc && altSrc !== videoSrc) {
      setUseAltSource(true);
      return;
    }
    setPlaybackFailed(true);
    setErrorDetail(`hls: ${data?.type || "?"} / ${data?.details || "?"}`);
  };
  useHlsSource(videoEl, videoSrc, isM3u8, handleHlsFatalError);

  useEffect(() => {
    if (!videoEl || !videoSrc) return undefined;
    let cancelled = false;
    const tryPlay = () => {
      if (cancelled || !activeRef.current) return;
      const p = videoEl.play?.();
      if (p && typeof p.catch === "function") {
        p.catch((err) => {
          setPlaybackFailed(true);
          setErrorDetail(`play() ditolak: ${err?.name || ""} ${err?.message || err}`);
        });
      }
    };
    const onReady = () => { setVideoReady(true); tryPlay(); };
    const MEDIA_ERROR_LABELS = { 1: "dibatalkan", 2: "gagal jaringan", 3: "gagal decode/format", 4: "format/URL tidak didukung" };
    const onError = () => {
      if (!useAltSource && altSrc && altSrc !== videoSrc) {
        setUseAltSource(true);
        return;
      }
      const mediaError = videoEl.error;
      const label = MEDIA_ERROR_LABELS[mediaError?.code] || "unknown";
      setPlaybackFailed(true);
      setErrorDetail(`video error ${mediaError?.code ?? "?"} (${label}): ${videoSrc}`);
    };
    videoEl.addEventListener("loadeddata", onReady);
    videoEl.addEventListener("canplay", onReady);
    videoEl.addEventListener("stalled", tryPlay);
    videoEl.addEventListener("error", onError);

    const onVisible = () => { if (!document.hidden) tryPlay(); };
    document.addEventListener("visibilitychange", onVisible);
    if (videoEl.readyState >= 2 && activeRef.current) onReady();
    return () => {
      cancelled = true;
      videoEl.removeEventListener("loadeddata", onReady);
      videoEl.removeEventListener("canplay", onReady);
      videoEl.removeEventListener("stalled", tryPlay);
      videoEl.removeEventListener("error", onError);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [videoEl, videoSrc, isM3u8, song, artist, coverSrc, useAltSource, altSrc]);

  useEffect(() => {
    const v = videoEl;
    if (!v) return;
    if (active) {
      if (v.paused) {
        const p = v.play?.();
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } else if (!v.paused) {
      v.pause();
    }
  }, [active, videoEl]);

  return (
    <div
      className="cosmicx-animated-cover"
      style={{ position: "relative", overflow: "hidden", borderRadius: radius, ...style }}
    >
      <SmartCover
        src={coverSrc} seed={seed} size={size} radius={radius} alt={alt}
        style={{ width: "100%", height: "100%", position: "absolute", inset: 0 }}
      />
      {wantVideo && (status === "loading" || (videoSrc && !videoReady && !playbackFailed)) && (
        <div className="cosmicx-animated-cover-loading" aria-hidden="true">
          <StarLoader size={20} color="#fff" />
        </div>
      )}
      {playbackFailed && showErrorDetail && (
        <div className="cosmicx-animated-cover-errbox" onClick={(e) => e.stopPropagation()}>
          {errorDetail || "Video animasi gagal diputar (tidak ada detail error)."}
        </div>
      )}
      {videoSrc && !playbackFailed && (
        <video
          key={videoSrc}
          ref={setVideoEl}
          muted
          loop
          playsInline
          autoPlay={active}
          preload="auto"
          poster={coverSrc || undefined}
          disablePictureInPicture
          aria-hidden="true"
          style={{
            position: "absolute", inset: 0, width: "100%", height: "100%",
            objectFit: "cover", opacity: videoReady ? 1 : 0,
            transition: "opacity 180ms ease-out",
          }}
        />
      )}
    </div>
  );
}