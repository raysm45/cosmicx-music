// D:\project\frontend\src\AppleQualityPicker.jsx
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, RefreshCw } from "lucide-react";
import { usePlayer, useUI } from "./context.jsx";
import { Api } from "./lib/api.js";
import { applyLiquidFilter, supportsRefraction } from "./lib/liquidGlass.js";
import { LiquidFilter } from "./lib/LiquidFilter.jsx";
import { LosslessMark } from "./LosslessBadge.jsx";
import "./styles/apple-quality.css";

function trackQueryArgs(track) {
  if (!track || track.source === "local") return null;
  const title = String(track.title || "").trim();
  if (!title) return null;
  const artist = String(track.artist?.name || (typeof track.artist === "string" ? track.artist : "") || "").trim();
  const videoId = String(track.videoId || "").trim();
  return { title, artist, videoId };
}

export function useAppleQualities(track) {
  const args = useMemo(() => trackQueryArgs(track), [track?.id, track?.videoId, track?.title, track?.artist?.name, track?.source]);
  const key = args ? (args.videoId ? `v:${args.videoId}` : `t:${args.title.toLowerCase()}::${args.artist.toLowerCase()}`) : "";

  const [state, setState] = useState(() => {
    if (!args) return { key: "", catalog: null, loading: false };
    const cached = Api.peekAppleQualities(args);
    return cached !== undefined
      ? { key, catalog: cached, loading: false }
      : { key, catalog: null, loading: true };
  });

  useEffect(() => {
    if (!args) {
      setState({ key: "", catalog: null, loading: false });
      return undefined;
    }
    const cached = Api.peekAppleQualities(args);
    if (cached !== undefined) {
      setState({ key, catalog: cached, loading: false });
      return undefined;
    }
    let alive = true;
    setState((prev) => (prev.key === key ? prev : { key, catalog: null, loading: true }));
    Api.appleQualities(args).then((data) => {
      if (!alive) return;
      setState({ key, catalog: data || null, loading: false });
    });
    return () => { alive = false; };
  }, [key, args]);

  return state.key === key ? state : { key, catalog: null, loading: !!args };
}

function classifyQuality(q) {
  if (!q) return "lossless";
  const id = String(q.id || "").toLowerCase();
  const codec = String(q.codec || "").toLowerCase();
  if (id.includes("atmos") || codec.includes("ec-3") || codec.includes("ec3") || codec.includes("eac3") || codec.includes("atmos")) {
    return "atmos";
  }
  if (id.includes("alac") || codec.includes("alac") || codec.includes("flac") || id.includes("lossless")) {
    const hires = Number(q.bitDepth) >= 24 && Number(q.sampleRate) > 48000;
    return hires ? "hires" : "lossless";
  }
  if (id.includes("heaac") || codec.includes("he-aac") || codec.includes("heaac")) {
    return "heaac";
  }
  return "aac";
}

function formatBitrate(kbps) {
  const n = Number(kbps);
  if (!isFinite(n) || n <= 0) return null;
  if (n >= 1000) return `${(n / 1000).toFixed(2)} Mbps`;
  return `${Math.round(n)} kbps`;
}

function formatSampleRate(sr) {
  const n = Number(sr);
  if (!isFinite(n) || n <= 0) return null;
  const khz = n >= 1000 ? n / 1000 : n;
  return `${Number(khz.toFixed(1))} kHz`;
}

function shortCodecName(q) {
  const raw = String(q?.codec || "").trim();
  const lo = raw.toLowerCase();
  if (lo.includes("alac")) return "ALAC";
  if (lo.includes("ec-3") || lo.includes("ec3") || lo.includes("eac3")) return "E-AC-3";
  if (lo.includes("he-aac") || lo.includes("heaac")) return "HE-AAC";
  if (lo.includes("aac-lc") || lo === "aaclc") return "AAC-LC";
  if (lo.includes("aac")) return "AAC-LC";
  if (lo.includes("flac")) return "FLAC";
  return raw ? raw.toUpperCase() : "ALAC";
}

function formatPrimaryLabel(q) {
  if (q?.label) return q.label;
  const kind = classifyQuality(q);
  if (kind === "lossless" || kind === "hires") {
    const bits = Number(q.bitDepth) > 0 ? `${q.bitDepth}-bit` : null;
    const sr = formatSampleRate(q.sampleRate);
    const spec = [bits, sr].filter(Boolean).join(" / ");
    return spec ? `ALAC \u00b7 ${spec}` : "ALAC Lossless";
  }
  const br = formatBitrate(q.kbps);
  if (kind === "atmos") return br ? `Dolby Atmos \u00b7 ${br}` : "Dolby Atmos";
  if (kind === "heaac") return br ? `HE-AAC \u00b7 ${br}` : "HE-AAC";
  return br ? `AAC \u00b7 ${br}` : "AAC";
}

function formatSubline(q) {
  const parts = [];
  const codec = shortCodecName(q);
  if (codec) parts.push(codec);
  const br = formatBitrate(q?.kbps);
  if (br) parts.push(br);
  const variant = String(q?.variant || "").trim();
  if (variant && variant.toLowerCase() !== "stereo" && variant.toLowerCase() !== "default") {
    const nice = variant.charAt(0).toUpperCase() + variant.slice(1);
    parts.push(nice);
  }
  return parts.join(" \u00b7 ");
}

function badgeLabelFor(kind) {
  if (kind === "atmos") return "Dolby Atmos";
  if (kind === "hires") return "Hi-Res Lossless";
  if (kind === "lossless") return "Lossless";
  if (kind === "heaac") return "HE-AAC";
  return "AAC";
}

function IconLosslessWave({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
      <path d="M2 7c1.6-4.4 3.4-4.4 5 0s3.4 4.4 5 0 3.4-4.4 5 0 3.4 4.4 5 0" />
      <path d="M5.2 7c1.2-2.6 2.6-2.6 3.8 0s2.6 2.6 3.8 0 2.6-2.6 3.8 0" opacity=".6" />
    </svg>
  );
}

function IconDolby({ size = 13 }) {
  return (
    <svg width={size} height={Math.round(size * 0.72)} viewBox="0 0 24 16" fill="currentColor" aria-hidden="true">
      <path d="M0 1h5.8C10 1 11.4 3.8 11.4 8s-1.4 7-5.6 7H0V1zm3.4 3.1v7.8h2.2c1.8 0 2.6-1.4 2.6-3.9S7.4 4.1 5.6 4.1H3.4zM24 1h-5.8C14 1 12.6 3.8 12.6 8s1.4 7 5.6 7H24V1zm-3.4 3.1v7.8h-2.2c-1.8 0-2.6-1.4-2.6-3.9s.8-3.9 2.6-3.9h2.2z" />
    </svg>
  );
}

function IconAac({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="1.2" y="6.2" width="1.8" height="3.6" rx=".9" />
      <rect x="4.3" y="3.8" width="1.8" height="8.4" rx=".9" />
      <rect x="7.4" y="2" width="1.8" height="12" rx=".9" />
      <rect x="10.5" y="4.5" width="1.8" height="7" rx=".9" />
      <rect x="13.5" y="6.5" width="1.5" height="3" rx=".75" />
    </svg>
  );
}

function CodecBadgeMini({ kind, compact = false }) {
  if (kind === "atmos") {
    return (
      <span className="npd-qbadge is-atmos">
        <IconDolby size={compact ? 11 : 13} />
        <span>{compact ? "Atmos" : "Dolby Atmos"}</span>
      </span>
    );
  }
  if (kind === "lossless" || kind === "hires") {
    return (
      <span className="npd-qbadge is-lossless">
        <IconLosslessWave size={compact ? 14 : 16} />
        <span>{kind === "hires" && !compact ? "Hi-Res Lossless" : "Lossless"}</span>
      </span>
    );
  }
  return (
    <span className="npd-qbadge is-aac">
      <IconAac size={compact ? 10 : 12} />
      <span>{kind === "heaac" && !compact ? "HE-AAC" : "AAC"}</span>
    </span>
  );
}

export function AppleQualityPicker({ track, catalog, tx, variant = "desktop" }) {
  const { appleQuality, switchingQualityId, selectAppleQuality, room } = usePlayer();
  const { settings } = useUI();
  const en = settings?.language !== "id";
  const isMobile = variant === "mobile";
  const [open, setOpen] = useState(false);
  const pillRef = useRef(null);
  const popRef = useRef(null);
  const [pos, setPos] = useState(null);
  const refract = supportsRefraction();
  const [lg, setLg] = useState("off");

  const qualities = catalog?.qualities || [];
  const activeItem = useMemo(() => {
    if (!qualities.length) return null;
    if (appleQuality) {
      const hit = qualities.find((q) => q.id === appleQuality);
      if (hit) return hit;
    }
    return qualities.find((q) => q.id === catalog?.default || q.default) || qualities[0];
  }, [qualities, appleQuality, catalog?.default]);

  const activeKind = classifyQuality(activeItem);
  const isSwitching = !!switchingQualityId;

  useEffect(() => {
    setOpen(false);
  }, [track?.id]);

  // Anchor position on desktop (mobile uses centered modal CSS).
  useLayoutEffect(() => {
    if (!open || isMobile) { setPos(null); return undefined; }
    const updatePos = () => {
      const pill = pillRef.current;
      if (!pill) return;
      const r = pill.getBoundingClientRect();
      const popW = Math.min(316, window.innerWidth - 28);
      const popH = popRef.current ? popRef.current.offsetHeight : 440;
      const margin = 14;
      let left = r.left + r.width / 2 - popW / 2;
      left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));
      let top = r.top - popH - 12;
      if (top < margin) {
        top = Math.max(margin, Math.min(window.innerHeight - popH - margin, (window.innerHeight - popH) / 2));
      }
      setPos({ left, top, width: popW });
    };
    updatePos();
    const raf = requestAnimationFrame(updatePos);
    window.addEventListener("resize", updatePos);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePos);
    };
  }, [open, isMobile, qualities.length, activeItem?.id]);

  // Exact same SVG displacement-refraction Liquid Glass engine as desktop PlayerBar (.cosmicx-player).
  useEffect(() => {
    if (!open || !refract || (!isMobile && !pos)) { setLg("off"); return undefined; }
    const el = popRef.current;
    if (!el) { setLg("off"); return undefined; }
    let tm = 0;
    const regen = () => {
      const flt = el.querySelector("#lg-qpop");
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!flt || w < 8 || h < 8) return;
      const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 26;
      applyLiquidFilter(flt, w, h, r);
      setLg("ready");
    };
    const raf = requestAnimationFrame(regen);
    const onSize = () => {
      clearTimeout(tm);
      tm = setTimeout(regen, 100);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onSize) : null;
    if (ro) ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(tm);
      if (ro) ro.disconnect();
    };
  }, [open, refract, isMobile, qualities.length, activeItem?.id, pos?.width, pos?.top]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (pillRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  if (!activeItem) return null;

  const activeCodecShort = shortCodecName(activeItem);
  const playbackMethod = activeCodecShort === "FLAC" ? "FLAC" : `${activeCodecShort} \u2192 FLAC`;
  const activeBitrate = formatBitrate(activeItem.kbps);
  const activeNote = activeItem.note || (
    activeKind === "lossless" || activeKind === "hires"
      ? (en
          ? "This browser cannot play ALAC directly, so it is being converted losslessly to FLAC for playback. Downloads retain the original ALAC."
          : "Browser ini tidak bisa memutar ALAC langsung, jadi dikonversi lossless ke FLAC saat diputar. Unduhan tetap memakai ALAC asli.")
      : (en
          ? `Converted to FLAC for browser playback (${activeCodecShort} source).`
          : `Dikonversi ke FLAC untuk pemutaran di browser (sumber ${activeCodecShort}).`)
  );

  const handlePick = (q) => {
    if (!q || room) return;
    if (q.id === activeItem.id && appleQuality === q.id) {
      setOpen(false);
      return;
    }
    selectAppleQuality(q.id, q);
  };

  const mobileKindCls = activeKind === "atmos"
    ? "is-atmos has-ico"
    : activeKind === "hires"
      ? "is-hires has-ico"
      : activeKind === "lossless"
        ? "is-lossless has-ico"
        : "";

  const trigger = isMobile ? (
    <button
      ref={pillRef}
      type="button"
      className={`cosmicx-quality ${mobileKindCls} ${isSwitching ? "is-switching" : ""}`}
      onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={tx ? tx("Kualitas audio", "Audio quality") : "Audio quality"}
      title={formatPrimaryLabel(activeItem)}
    >
      {isSwitching
        ? <RefreshCw size={11} className="npd-spin" />
        : (activeKind === "lossless" || activeKind === "hires" || activeKind === "atmos")
          ? <LosslessMark className="q-ico" />
          : null}
      <span className="m">{badgeLabelFor(activeKind)}</span>
    </button>
  ) : (
    <button
      ref={pillRef}
      type="button"
      className={`npd-qpill ${open ? "is-open" : ""} ${isSwitching ? "is-switching" : ""}`}
      onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={tx ? tx("Kualitas audio", "Audio quality") : "Audio quality"}
      title={formatPrimaryLabel(activeItem)}
    >
      {isSwitching
        ? <RefreshCw size={11} className="npd-spin" />
        : activeKind === "atmos"
          ? <IconDolby size={12} />
          : (activeKind === "lossless" || activeKind === "hires")
            ? <IconLosslessWave size={15} />
            : <IconAac size={11} />}
      <span>{badgeLabelFor(activeKind)}</span>
    </button>
  );

  return (
    <>
      {trigger}

      {open && createPortal(
        <>
          {isMobile && (
            <div
              className="npd-qpop-backdrop"
              onClick={(e) => { e.stopPropagation(); setOpen(false); }}
              onPointerDown={(e) => e.stopPropagation()}
            />
          )}
          <div
            ref={popRef}
            className={`npd-qpop ${isMobile ? "is-mobile" : ""} ${lg === "ready" ? "lg-ready" : ""}`}
            role="dialog"
            aria-modal={isMobile ? "true" : undefined}
            aria-label={tx ? tx("Pilih kualitas audio", "Select audio quality") : "Select audio quality"}
            style={!isMobile ? (pos ? { left: pos.left, top: pos.top, width: pos.width } : { opacity: 0, pointerEvents: "none" }) : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            {refract && (
              <svg width="0" height="0" style={{ position: "absolute", pointerEvents: "none" }} aria-hidden="true" focusable="false">
                <defs><LiquidFilter id="lg-qpop" /></defs>
              </svg>
            )}
            <span className="lg-warp" aria-hidden="true" />
            <span className="lg-rim lg-rim-screen" aria-hidden="true" />
            <span className="lg-rim lg-rim-overlay" aria-hidden="true" />

            <div className="npd-qpop-head">
              <CodecBadgeMini kind={activeKind} />
              <div className="npd-qpop-title">{formatPrimaryLabel(activeItem)}</div>

              <div className="npd-qpop-meta">
                <span className="k">{en ? "Playback method" : "Metode putar"}</span>
                <span className="v">{playbackMethod}</span>
                {activeBitrate && (
                  <>
                    <span className="k">{en ? "Bitrate" : "Bitrate"}</span>
                    <span className="v">{activeBitrate}</span>
                  </>
                )}
                {Number(activeItem.channels) > 0 && (
                  <>
                    <span className="k">{en ? "Channels" : "Saluran"}</span>
                    <span className="v">{activeItem.channels}</span>
                  </>
                )}
              </div>

              {activeNote && <p className="npd-qpop-note">{activeNote}</p>}
            </div>

            <div className="npd-qpop-sep" />
            <div className="npd-qpop-sec">{en ? "Switch quality" : "Ganti kualitas"}</div>

            <div className="npd-qpop-list cosmicx-scroll" role="menu">
              {qualities.map((q) => {
                const kind = classifyQuality(q);
                const isActive = q.id === activeItem.id;
                const isItemSwitching = switchingQualityId === q.id;
                const sub = formatSubline(q);
                return (
                  <button
                    key={q.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    disabled={!!room}
                    className={`npd-qpop-row ${isActive ? "is-active" : ""}`}
                    onClick={() => handlePick(q)}
                  >
                    <span className="npd-qpop-ico">
                      <CodecBadgeMini kind={kind} compact />
                    </span>
                    <span className="npd-qpop-txt">
                      <span className="t">{formatPrimaryLabel(q)}</span>
                      {sub && <span className="s">{sub}</span>}
                    </span>
                    <span className="npd-qpop-end" aria-hidden="true">
                      {isItemSwitching
                        ? <RefreshCw size={14} className="npd-spin" />
                        : isActive
                          ? <Check size={15} strokeWidth={2.4} />
                          : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  );
}
