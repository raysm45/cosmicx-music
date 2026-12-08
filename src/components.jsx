import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, memo, Component } from "react";
import { createPortal } from "react-dom";
import {
  Play, Pause, SkipBack, SkipForward, Shuffle, Repeat, Repeat1, Volume2, Volume1,
  VolumeX, Heart, Search, Home as HomeIcon, Library, ListMusic, ChevronDown,
  ChevronLeft, ChevronRight, X, Plus, Users, LogIn, MoreHorizontal, Clock,
  Check, ArrowLeft, Sun, Moon, Music2, Share2, UserPlus, Radio, Settings as SettingsIcon,
  Lock, Globe, Crown, AlertTriangle, GripVertical, Trash2, Film, Send,
  PanelLeft, PanelRight, Type, Star, Airplay, Mic, MessageSquareQuote, Smile,
  Cast, Info, Copy, ListPlus, SlidersHorizontal, Gauge, Maximize, Minimize, Github, Sparkles, RefreshCw,
  ExternalLink, Rewind, FastForward,
  Headphones, User, List, Infinity as InfinityIcon, AudioLines, Languages, Music, Volume as VolumeNone,
  Download,
} from "lucide-react";
import {
  usePlayer, usePlayerTime, getPlaybackTime, useUI,
  SIDEBAR_MIN_W, SIDEBAR_MAX_W, RIGHTPANEL_MIN_W, RIGHTPANEL_MAX_W,
} from "./context.jsx";
import { useRouter, Link } from "./router.jsx";
import { EqualizerPage, TempoPitchPage, fxSummary } from "./AudioFxPages.jsx";
import { CoverArt, SmartCover, AnimatedCover, StarMark, StarLoader, AnimatedLogo, CosmicxLogo, prefetchAnimatedArtwork } from "./lib/brand.jsx";
import { peekArtistProfile, loadArtistProfile, loadTrackArtists, menuArtists } from "./lib/artistProfile.js";
import { replaySeasonYear } from "./lib/replay.js";
import { formatTime, formatDuration, relativeTime, formatClockTime, clamp, isRelevantArtistMatch, cleanTrackTitleForLyrics } from "./lib/utils.js";
import { Api } from "./lib/api.js";
import { applyLiquidFilter, supportsRefraction } from "./lib/liquidGlass.js";
import { LiquidFilter } from "./lib/LiquidFilter.jsx";
import { beginHeavyTransition, subscribeHeavyTransition, isHeavyTransition, isLowEndDevice, isLyricsLite } from "./lib/perf.js";
import { unifyAudioInfoFields, formatBadgeText, describeQuality, isAudioInfoSettled, qualityDialogInfo, reconcileFormat, servedInfoFormat, getPreferredAudioFormat } from "./lib/audioFormat.js";
import { QualityDialog, LyricsProviderMobileSheet } from "./NpxDialogs.jsx";
import { LosslessMark } from "./LosslessBadge.jsx";
import { openDownload } from "./DownloadSheet.jsx";
import { useFlacUpgrade } from "./lib/flacUpgrade.js";
import { PlaybackErrorNotice, PlaybackErrorInline, useActivePlaybackError } from "./PlaybackErrorNotice.jsx";
import { registerNowPlayingSheet, sheetPeekStart, sheetPeekMove, sheetPeekEnd } from "./lib/sheetPeek.js";
import { MeshGradient, useCoverPalette } from "./lib/MeshGradient.jsx";
export function resolveAvatarUrl(user) {
  if (!user) return null;
  const raw = user.avatarUrl || user.avatar_url || user.picture || user.photo || user.photoUrl
    || user.image || user.imageUrl || user.avatar || null;
  if (!raw || typeof raw !== "string") return null;
  if (/^(https?:)?\/\//i.test(raw) || raw.startsWith("data:") || raw.startsWith("/")) {
    return raw.startsWith("//") ? `https:${raw}` : raw;
  }
  const discordId = user.discordId || user.discord_id || user.providerId || user.provider_id || user.id;
  if (discordId) {
    const ext = raw.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${discordId}/${raw}.${ext}?size=128`;
  }
  return null;
}
export function resolveDisplayName(user) {
  if (!user) return "";
  return user.displayName || user.display_name || user.global_name || user.globalName
    || user.name || user.username || "";
}

export function Avatar({ user, className = "", title }) {
  const url = resolveAvatarUrl(user);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [url]);
  const name = resolveDisplayName(user);
  const showImg = url && !failed;
  return (
    <span className={`cosmicx-avatar ${showImg ? "has-img" : ""} ${className}`.trim()} title={title}>
      {showImg
        ? <img src={url} alt={name} referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)} />
        : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function usePanelResize({ width, setWidth, min, max, side }) {
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, width: 0 });
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    function onMove(e) {
      if (!draggingRef.current) return;
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const delta = clientX - startRef.current.x;
      const next = side === "left" ? startRef.current.width + delta : startRef.current.width - delta;
      setWidth(clamp(Math.round(next), min, max));
    }
    function onUp() {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setIsDragging(false);
      document.body.classList.remove("cosmicx-resizing");
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onUp);
    };
  }, [min, max, setWidth, side]);

  const onDragStart = useCallback((e) => {
    e.preventDefault();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    draggingRef.current = true;
    startRef.current = { x: clientX, width };
    setIsDragging(true);
    document.body.classList.add("cosmicx-resizing");
  }, [width]);

  return { onDragStart, isDragging };
}

function useVerticalSwipe({ active, direction = "down", onTrigger, dragRef, scrollRef, threshold = 90, velocityThreshold = 0.45, moveSelf = true, onDragStart, onDragMove, onDragEnd }) {
  const stRef = useRef({ pointerId: null, dragging: false, startY: 0, startTime: 0, dragStartTime: 0, delta: 0, blocked: false });

  const reset = () => { stRef.current = { pointerId: null, dragging: false, startY: 0, startTime: 0, dragStartTime: 0, delta: 0, blocked: false }; };

  const onPointerDown = useCallback((e) => {
    if (!active) return;
    const blocked = direction === "down" && !!scrollRef?.current && scrollRef.current.scrollTop > 0;
    stRef.current = { pointerId: e.pointerId, dragging: false, startY: e.clientY, startTime: Date.now(), dragStartTime: 0, delta: 0, blocked };
  }, [active, direction, scrollRef]);

  const onPointerMove = useCallback((e) => {
    const st = stRef.current;
    if (st.pointerId !== e.pointerId) return;
    if (st.blocked) return;
    const raw = e.clientY - st.startY;
    const signed = direction === "down" ? raw : -raw;
    if (!st.dragging) {
      if (Math.abs(raw) < 6) return;
      if (signed < 0) { reset(); return; }
      st.dragging = true;
      st.dragStartTime = Date.now();
      if (moveSelf && dragRef?.current) {
        dragRef.current.style.transition = "none";
        dragRef.current.style.willChange = "transform";
      }
      onDragStart?.();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }
    if (st.dragging) { try { e.preventDefault(); } catch {} }
    st.delta = Math.max(0, signed);
    if (moveSelf && dragRef?.current) {
      const px = direction === "down" ? st.delta : -st.delta;
      dragRef.current.style.transform = `translate3d(0, ${px}px, 0)`;
    }
    onDragMove?.(st.delta);
  }, [direction, dragRef, moveSelf, onDragStart, onDragMove]);

  const finish = useCallback((commit) => {
    const wasDragging = stRef.current.dragging;
    if (moveSelf && dragRef?.current) { dragRef.current.style.transition = ""; dragRef.current.style.transform = ""; dragRef.current.style.willChange = ""; }
    if (wasDragging) onDragEnd?.(commit);
    if (commit) onTrigger();
    reset();
  }, [dragRef, onTrigger, moveSelf, onDragEnd]);

  const onPointerUp = useCallback((e) => {
    const st = stRef.current;
    if (st.pointerId !== e.pointerId) return;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    if (!st.dragging) { reset(); return; }
    const elapsed = Math.max(1, Date.now() - st.dragStartTime);
    const velocity = st.delta / elapsed;
    finish(st.delta > threshold || velocity > velocityThreshold);
  }, [finish, threshold, velocityThreshold]);

  const onPointerCancel = useCallback((e) => {
    const st = stRef.current;
    if (st.pointerId !== e.pointerId) return;
    finish(false);
  }, [finish]);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
}

export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { console.error("cosmicx crashed:", error, info); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="cosmicx-crash">
        <StarMark size={40} color="var(--ink-faint)" />
        <div className="title">Ada yang salah di halaman ini</div>
        <div className="sub">Coba muat ulang. Kalau masih kejadian, kabarin ke kami ya.</div>
        <button className="cosmicx-btn-primary" onClick={() => { this.setState({ error: null }); window.location.href = "/beranda"; }}>
          Kembali ke beranda
        </button>
      </div>
    );
  }
}

class SoftBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null, key: props.resetKey }; }
  static getDerivedStateFromError(error) { return { error }; }
  static getDerivedStateFromProps(props, state) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }
  componentDidCatch(error) { console.error("cosmicx soft-fail:", error); }
  render() { return this.state.error ? (this.props.fallback ?? null) : this.props.children; }
}

function seededRand(seed) {
  let h = 0;
  const s = String(seed || "x");
  for (let i = 0; i < s.length; i++) { h = (h << 5) - h + s.charCodeAt(i); h |= 0; }
  return () => {
    h = (h * 1103515245 + 12345) & 0x7fffffff;
    return (h % 1000) / 1000;
  };
}

function WaveformBars({ seed, className }) {
  const bars = useMemo(() => {
    const rand = seededRand(seed);
    const n = 64;
    const out = [];
    let last = 0.5;
    for (let i = 0; i < n; i++) {
      const jitter = (rand() - 0.5) * 0.7;
      last = Math.max(0.14, Math.min(1, last * 0.55 + 0.45 * (0.55 + jitter)));
      out.push(last);
    }
    return out;
  }, [seed]);
  return (
    <div className={`cosmicx-waveform ${className || ""}`} aria-hidden="true">
      {bars.map((h, i) => <span key={i} style={{ height: `${Math.round(h * 100)}%` }} />)}
    </div>
  );
}

export function Scrubber({ getRatio, onSeekRatio, registerFill, registerThumb, className = "", loading = false, waveformSeed = null }) {
  const trackRef = useRef(null);
  const dragIdRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const { mixMarkerRatio, isMixing } = usePlayer();
  const hasMix = mixMarkerRatio != null;
  const [settling, setSettling] = useState(false);
  const wasMixingRef = useRef(false);
  useEffect(() => {
    if (wasMixingRef.current && !isMixing) {
      setSettling(true);
      const id = setTimeout(() => setSettling(false), 700);
      wasMixingRef.current = isMixing;
      return () => clearTimeout(id);
    }
    wasMixingRef.current = isMixing;
  }, [isMixing]);

  const ratioFromEvent = (e) => {
    const rect = trackRef.current.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  };
  const endDrag = useCallback((e) => {
    if (dragIdRef.current == null) return;
    const id = dragIdRef.current;
    dragIdRef.current = null;
    setDragging(false);
    try { trackRef.current?.releasePointerCapture(e?.pointerId ?? id); } catch {}
  }, []);
  useEffect(() => {
    if (!dragging) return;
    const stop = (e) => endDrag(e);
    window.addEventListener("pointerup", stop, true);
    window.addEventListener("pointercancel", stop, true);
    window.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("pointerup", stop, true);
      window.removeEventListener("pointercancel", stop, true);
      window.removeEventListener("blur", stop);
    };
  }, [dragging, endDrag]);

  const showSkeleton = loading && !dragging;
  const cls = [
    "cosmicx-scrubber",
    dragging ? "dragging" : "",
    waveformSeed ? "has-waveform" : "",
    showSkeleton ? "is-loading" : "",
    hasMix && !isMixing ? "has-mix" : "",
    hasMix && isMixing ? "is-mixing" : "",
    settling ? "mix-settle" : "",
    className,
  ].filter(Boolean).join(" ");
  return (
    <div
      ref={trackRef} className={cls}
      style={hasMix ? { "--mix-zone": `${((1 - mixMarkerRatio) * 100).toFixed(3)}%` } : undefined}
      onPointerDown={(e) => {
        if (loading) return;
        if (e.pointerType === "mouse" && e.button !== 0) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
        dragIdRef.current = e.pointerId;
        setDragging(true);
        onSeekRatio(ratioFromEvent(e));
      }}
      onPointerMove={(e) => {
        if (dragIdRef.current !== e.pointerId) return;
        if (e.pointerType === "mouse" && (e.buttons & 1) === 0) { endDrag(e); return; }
        onSeekRatio(ratioFromEvent(e));
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      role="slider" aria-label="Posisi lagu" aria-busy={showSkeleton || undefined} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((getRatio ? getRatio() : 0) * 100)}
    >
      <div className="track">
        {waveformSeed && <WaveformBars seed={waveformSeed} className="wave-bg" />}
        <div className="fill" ref={registerFill}>
          {waveformSeed && <WaveformBars seed={waveformSeed} className="wave-fg" />}
        </div>
        {hasMix && !isMixing && <div className="mix-marker" style={{ left: `calc(${mixMarkerRatio.toFixed(5)} * (100% - 3px))` }} aria-hidden="true" />}
        {showSkeleton && <div className="skeleton-shine scrub-skel" aria-hidden="true" />}
      </div>
      <div className="thumb" ref={registerThumb} />
    </div>
  );
}

export function VolumeControl({ showEndIcon = false, coneAtZero = false, popover = false }) {
  const { volume, muted, setVolume, toggleMute } = usePlayer();
  const { t } = useUI();
  const trackRef = useRef(null);
  const rootRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [bumping, setBumping] = useState(false);
  const [open, setOpen] = useState(false);
  const bumpTimerRef = useRef(null);
  const effective = muted ? 0 : volume;
  // mode popover: klik pertama membuka slider, klik berikutnya baru mute/unmute
  const onIconClick = () => { if (popover && !open) { setOpen(true); return; } toggleMute(); };

  useEffect(() => {
    if (!popover || !open) return;
    const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown, true); document.removeEventListener("keydown", onKey); };
  }, [popover, open]);
  const ratioFromEvent = (e) => { const r = trackRef.current.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  const VolIcon = effective === 0 ? ((coneAtZero && !muted) ? VolumeNone : VolumeX) : effective < 0.5 ? Volume1 : Volume2;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e) => {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? -e.deltaY : e.deltaX;
      const step = delta > 0 ? 0.05 : -0.05;
      setVolume(clamp(effective + step, 0, 1));
      setBumping(true);
      clearTimeout(bumpTimerRef.current);
      bumpTimerRef.current = setTimeout(() => setBumping(false), 260);
    };
    root.addEventListener("wheel", onWheel, { passive: false });
    return () => { root.removeEventListener("wheel", onWheel); clearTimeout(bumpTimerRef.current); };
  }, [effective, setVolume]);

  return (
    <div className={`cosmicx-vol ${bumping ? "is-bumping" : ""} ${dragging ? "dragging" : ""} ${popover && open ? "is-open" : ""}`} ref={rootRef}>
      <button className="cosmicx-icon-btn sm" onClick={onIconClick} aria-label={muted ? t("unmute") : t("mute")} {...(popover ? { "aria-expanded": open } : {})}>{coneAtZero ? <NpxVolLowIcon /> : <VolIcon size={17} />}</button>
      <div
        ref={trackRef} className="track"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); setVolume(ratioFromEvent(e)); }}
        onPointerMove={(e) => { if (dragging) setVolume(ratioFromEvent(e)); }}
        onPointerUp={(e) => { setDragging(false); try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {} }}
        onPointerCancel={(e) => { setDragging(false); try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {} }}
        role="slider" aria-label={t("volume")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(effective * 100)}
      >
        <div className="fill" style={{ width: `${effective * 100}%` }} />
      </div>
      {showEndIcon && <span className="vol-end">{coneAtZero ? <NpxVolHighIcon /> : <Volume2 size={17} />}</span>}
    </div>
  );
}

export function useScrubberBinding() {
  const { duration, seekRatio, registerProgressEl } = usePlayer();
  const currentTime = usePlayerTime();
  const fillCleanupRef = useRef(null);
  const thumbCleanupRef = useRef(null);
  const registerFill = useCallback((el) => {
    fillCleanupRef.current?.();
    fillCleanupRef.current = el ? registerProgressEl(el, "width") : null;
  }, [registerProgressEl]);
  const registerThumb = useCallback((el) => {
    thumbCleanupRef.current?.();
    thumbCleanupRef.current = el ? registerProgressEl(el, "left") : null;
  }, [registerProgressEl]);
  const getRatio = useCallback(() => (duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0), [currentTime, duration]);
  return { registerFill, registerThumb, getRatio, onSeekRatio: seekRatio, currentTime, duration };
}

export function useScrubberBindingStatic() {
  const { duration, seekRatio, registerProgressEl } = usePlayer();
  const fillCleanupRef = useRef(null);
  const thumbCleanupRef = useRef(null);
  const registerFill = useCallback((el) => {
    fillCleanupRef.current?.();
    fillCleanupRef.current = el ? registerProgressEl(el, "width") : null;
  }, [registerProgressEl]);
  const registerThumb = useCallback((el) => {
    thumbCleanupRef.current?.();
    thumbCleanupRef.current = el ? registerProgressEl(el, "left") : null;
  }, [registerProgressEl]);
  const getRatio = useCallback(() => (duration > 0 ? Math.max(0, Math.min(1, getPlaybackTime() / duration)) : 0), [duration]);
  return { registerFill, registerThumb, getRatio, onSeekRatio: seekRatio, duration };
}

const NpxElapsed = memo(function NpxElapsed({ loading }) {
  const t = usePlayerTime();
  return <span className="cosmicx-time">{loading ? "\u2013\u2013" : formatTime(t)}</span>;
});

const NpxRemaining = memo(function NpxRemaining({ loading, duration }) {
  const t = usePlayerTime();
  const remaining = Math.max(0, (duration || 0) - (t || 0));
  return <span className="cosmicx-time right">{loading ? "\u2013\u2013" : `-${formatTime(remaining)}`}</span>;
});

const NpxLyricsTimedLive = memo(function NpxLyricsTimedLive(props) {
  const t = usePlayerTime();
  return <AppleLyricsPane {...props} currentTime={t} />;
});

const NpxLyricsTimedFrozen = memo(function NpxLyricsTimedFrozen(props) {
  return <AppleLyricsPane {...props} currentTime={0} />;
});

const NpxLyricsTimed = memo(function NpxLyricsTimed({ active, ...rest }) {
  return active ? <NpxLyricsTimedLive {...rest} /> : <NpxLyricsTimedFrozen {...rest} />;
});

function useArtistProfile(artist) {
  const [data, setData] = useState(() => { const c = peekArtistProfile(artist); return c === undefined ? null : c; });
  useEffect(() => {
    const c = peekArtistProfile(artist);
    if (c !== undefined) { setData(c); return; }
    let alive = true;
    loadArtistProfile(artist).then((d) => { if (alive) setData(d); });
    return () => { alive = false; };
  }, [artist]);
  return data;
}

function TrackMenuArtistRow({ artist, onGo }) {
  const { t } = useUI();
  const info = useArtistProfile(artist);
  const image = artist.image || artist.avatar || artist.thumbnail || info?.image || null;
  const target = artist.id || info?.id || (info ? artist.name : null);
  return (
    <button className="cosmicx-trackmenu-link" disabled={!target} onClick={() => onGo(target)}>
      <span className="thumb round">
        {image && <SmartCover src={image} seed={String(artist.id || artist.name)} size={64} radius={999} style={{ width: "100%", height: "100%" }} />}
      </span>
      <span className="txt"><small>{t("artistLabel")}</small><b>{artist.name}</b></span>
    </button>
  );
}

function TrackMenuSheet({ menu, onClose }) {
  const { liked, toggleLike, addToQueueEnd, playNextInQueue, playSingle } = usePlayer();
  const { openAddToPlaylist, pushToast, t, settings } = useUI();
  const { navigate } = useRouter();
  const track = menu.track;
  const isLiked = liked.has(String(track.videoId || track.id));
  const artists = track.artists?.length ? track.artists : (track.artist ? [track.artist] : []);
  const allArtists = menuArtists(track);
  const artistName = artists.map((a) => a.name).filter(Boolean).join(", ");
  const albumTitle = track.album?.title || track.albumTitle || "";
  const removeItem = menu.items?.removeItem || null;
  const up = useFlacUpgrade(track?.source !== "local" ? track : null, settings?.language === "en" ? "en" : "id");
  const run = (fn) => () => { onClose(); fn && fn(); };

  return createPortal(
    <div className="cosmicx-trackmenu-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onContextMenu={(e) => { e.preventDefault(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="cosmicx-trackmenu" role="dialog" aria-label={track.title}>
        <div className="cosmicx-trackmenu-head">
          <span className="cover"><SmartCover src={track.cover} seed={track.id + track.title} size={96} radius={6} style={{ width: "100%", height: "100%" }} /></span>
          <div className="txt">
            <div className="t">{track.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}{track.title}</div>
            <div className="a">{artistName || "\u2014"}</div>
          </div>
          <button className={`like ${isLiked ? "on" : ""}`} onClick={() => toggleLike(track)} aria-label={t("like")}>
            <Heart size={18} fill={isLiked ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="cosmicx-trackmenu-list">
          <button className="cosmicx-trackmenu-item" onClick={run(() => playSingle(track))}>
            <Play size={20} fill="currentColor" /><span>{t("menuPlayNow")}</span>
          </button>
          <button className="cosmicx-trackmenu-item" onClick={run(() => playNextInQueue(track))}>
            <ListMusic size={20} /><span>{t("menuPlayNext")}</span>
          </button>
          <button className="cosmicx-trackmenu-item" onClick={run(() => addToQueueEnd(track))}>
            <ListPlus size={20} /><span>{t("menuAddQueue")}</span>
          </button>
          <button className="cosmicx-trackmenu-item" onClick={run(() => openAddToPlaylist(track))}>
            <ListPlus size={20} /><span>{t("menuAddPlaylist")}</span><ChevronRight size={18} className="chev" />
          </button>
          {up.actionVisible && (
            <button className="cosmicx-trackmenu-item" disabled={up.isRunning} onClick={run(() => up.trigger(pushToast))}>
              {up.isRunning ? <RefreshCw size={20} className="cx-up-spin" /> : up.isRetry ? <RefreshCw size={20} /> : <Sparkles size={20} />}
              <span>{up.actionLabel}</span>
            </button>
          )}
          {track.source !== "local" && (
            <button className="cosmicx-trackmenu-item" onClick={run(() => openDownload(track))}>
              <Download size={20} /><span>{t("menuDownload")}</span>
            </button>
          )}
          <button className="cosmicx-trackmenu-item" onClick={run(() => { shareTrack(track, pushToast, t); })}>
            <Share2 size={20} /><span>{t("menuShareSong")}</span>
          </button>
          <button className="cosmicx-trackmenu-item" onClick={run(() => { navigator.clipboard?.writeText(buildShareUrl(track)); pushToast(t("linkCopied")); })}>
            <Copy size={20} /><span>{t("menuCopyLink")}</span>
          </button>
          {removeItem && (
            <button className="cosmicx-trackmenu-item danger" onClick={run(removeItem.onSelect)}>
              <X size={20} /><span>{removeItem.label}</span>
            </button>
          )}
        </div>

        {(albumTitle || allArtists.length > 0) && (
          <div className="cosmicx-trackmenu-foot">
            {albumTitle && (
              <button className="cosmicx-trackmenu-link" disabled={!track.album?.id} onClick={run(() => navigate("album", { params: { id: track.album.id } }))}>
                <span className="thumb"><SmartCover src={track.cover} seed={track.id + track.title} size={64} radius={4} style={{ width: "100%", height: "100%" }} /></span>
                <span className="txt"><small>{t("albumLabel")}</small><b>{albumTitle}</b></span>
              </button>
            )}
            {allArtists.map((a) => (
              <TrackMenuArtistRow key={a.id || a.name} artist={a} onGo={(target) => { onClose(); navigate("artist", { params: { id: target } }); }} />
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
function MenuSheet({ menu, onClose }) {
  const sheet = menu.items.sheet;
  const run = (fn) => () => { onClose(); fn && fn(); };
  return createPortal(
    <div className="cosmicx-trackmenu-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onContextMenu={(e) => { e.preventDefault(); if (e.target === e.currentTarget) onClose(); }}>
      <div className="cosmicx-trackmenu" role="dialog" aria-label={sheet.title}>
        <div className="cosmicx-trackmenu-head">
          <span className="cover"><SmartCover src={sheet.cover} seed={sheet.seed || sheet.title} size={96} radius={6} style={{ width: "100%", height: "100%" }} /></span>
          <div className="txt">
            <div className="t">{sheet.title}</div>
            {sheet.subtitle ? <div className="a">{sheet.subtitle}</div> : null}
          </div>
        </div>
        <div className="cosmicx-trackmenu-list">
          {menu.items.map((item, i) => (
            item.divider ? <div key={i} className="cosmicx-trackmenu-divider" /> : (
              <button key={i} className={`cosmicx-trackmenu-item ${item.danger ? "danger" : ""}`} disabled={item.disabled} onClick={run(item.onSelect)}>
                {item.icon}<span>{item.label}</span>
              </button>
            )
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function GlobalContextMenu() {
  const { contextMenu, closeContextMenu } = useUI();
  const menuRef = useRef(null);
  useEffect(() => {
    if (!contextMenu) return;
    const isSheet = !!contextMenu.track || !!contextMenu.items?.sheet;
    function onDown(e) { if (!isSheet && menuRef.current && !menuRef.current.contains(e.target)) closeContextMenu(); }
    function onKey(e) { if (e.key === "Escape") closeContextMenu(); }
    function onScroll() { if (!isSheet) closeContextMenu(); }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); window.removeEventListener("scroll", onScroll, true); };
  }, [contextMenu, closeContextMenu]);

  if (!contextMenu) return null;
  if (contextMenu.track) return <TrackMenuSheet menu={contextMenu} onClose={closeContextMenu} />;
  if (contextMenu.items?.sheet) return <MenuSheet menu={contextMenu} onClose={closeContextMenu} />;

  const menuW = 240;
  const left = Math.min(contextMenu.x, window.innerWidth - menuW - 8);
  const top = Math.min(contextMenu.y, window.innerHeight - contextMenu.items.length * 38 - 16);

  return (
    <div ref={menuRef} className="cosmicx-ctxmenu" style={{ top, left, width: menuW }}>
      {contextMenu.items.map((item, i) => (
        item.divider ? <div key={i} className="cosmicx-ctxmenu-divider" /> : (
          <button key={i} className="cosmicx-menu-item" onClick={() => { item.onSelect?.(); closeContextMenu(); }} disabled={item.disabled}>
            {item.icon}<span>{item.label}</span>
          </button>
        )
      ))}
    </div>
  );
}

export function CustomSelect({ value, options, onChange, placeholder, className = "", disabled = false }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [rect, setRect] = useState(null);
  const [highlight, setHighlight] = useState(-1);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const closeTimerRef = useRef(null);

  const selectedIndex = options.findIndex((o) => o.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  const doClose = useCallback(() => {
    setOpen((wasOpen) => {
      if (!wasOpen) return wasOpen;
      setClosing(true);
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = setTimeout(() => setClosing(false), 160);
      return false;
    });
  }, []);

  const doOpen = () => {
    if (disabled) return;
    const r = triggerRef.current.getBoundingClientRect();
    setRect(r);
    setHighlight(selectedIndex >= 0 ? selectedIndex : 0);
    clearTimeout(closeTimerRef.current);
    setClosing(false);
    setOpen(true);
  };

  const toggle = () => { if (!disabled) (open ? doClose() : doOpen()); };

  useEffect(() => {
    if (!open) return;
    function onDown(e) {
      if (triggerRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      doClose();
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); doClose(); triggerRef.current?.focus(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(options.length - 1, h + 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(0, h - 1)); }
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const o = options[highlight];
        if (o) { onChange(o.value); doClose(); triggerRef.current?.focus(); }
      }
    }
    function onReflow() { if (triggerRef.current) setRect(triggerRef.current.getBoundingClientRect()); }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onReflow, true);
    window.addEventListener("resize", onReflow);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onReflow, true);
      window.removeEventListener("resize", onReflow);
    };
  }, [open, options, highlight, onChange, doClose]);

  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  const showMenu = open || closing;
  const menuStyle = useMemo(() => {
    if (!rect) return { display: "none" };
    const gap = 6;
    const estHeight = Math.min(280, options.length * 38 + 10);
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp = spaceBelow < estHeight + 12 && spaceAbove > spaceBelow;
    const style = {
      left: rect.left,
      width: Math.max(rect.width, 160),
      maxHeight: Math.min(280, (openUp ? spaceAbove : spaceBelow) - 16),
    };
    if (openUp) { style.bottom = window.innerHeight - rect.top + gap; style.transformOrigin = "bottom"; }
    else { style.top = rect.bottom + gap; style.transformOrigin = "top"; }
    return style;
  }, [rect, options.length]);

  return (
    <div className={`cosmicx-cselect ${className}`}>
      <button
        type="button"
        ref={triggerRef}
        className={`cosmicx-cselect-trigger ${open ? "is-open" : ""} ${disabled ? "is-disabled" : ""}`}
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={disabled || undefined}
      >
        <span className="cosmicx-cselect-value">{selected ? selected.label : (placeholder || "")}</span>
        <ChevronDown size={15} className="cosmicx-cselect-chevron" />
      </button>
      {showMenu && createPortal(
        <div
          ref={menuRef}
          className={`cosmicx-cselect-menu ${closing ? "is-closing" : "is-opening"}`}
          style={menuStyle}
          role="listbox"
        >
          {options.map((o, i) => (
            <div
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              className={`cosmicx-cselect-option ${o.value === value ? "is-selected" : ""} ${i === highlight ? "is-highlighted" : ""}`}
              onMouseEnter={() => setHighlight(i)}
              onClick={() => { onChange(o.value); doClose(); triggerRef.current?.focus(); }}
            >
              <span>{o.label}</span>
              {o.value === value && <Check size={14} className="cosmicx-cselect-check" />}
            </div>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

export function Checkbox({ checked, onChange, label, disabled = false, className = "" }) {
  return (
    <label className={`cosmicx-checkbox ${checked ? "is-checked" : ""} ${disabled ? "is-disabled" : ""} ${className}`}>
      <button
        type="button"
        className="cosmicx-checkbox-box"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
      >
        <Check size={13} className="cosmicx-checkbox-mark" />
      </button>
      {label && <span className="cosmicx-checkbox-label">{label}</span>}
    </label>
  );
}

export function buildShareUrl(track) {
  const origin = window.location.origin;
  if (track.album?.id) return `${origin}/album/${track.album.id}?track=${encodeURIComponent(track.id)}`;
  if (track.artist?.id) return `${origin}/artist/${track.artist.id}?track=${encodeURIComponent(track.id)}`;
  return `${origin}/cari?q=${encodeURIComponent(track.title)}`;
}
export async function shareLink({ title, text, url }) {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, text, url });
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
    }
  }
  try { await navigator.clipboard?.writeText(url); return "copied"; } catch { return "cancelled"; }
}

export function shareTrack(track, pushToast, t) {
  const artistName = (track.artists?.length ? track.artists : (track.artist ? [track.artist] : [])).map((a) => a.name).filter(Boolean).join(", ");
  return shareLink({
    title: track.title,
    text: artistName ? `${track.title} \u2014 ${artistName}` : track.title,
    url: buildShareUrl(track),
  }).then((r) => { if (r === "copied") pushToast(t("linkCopied")); return r; });
}

export function useTrackMenuItems(track, opts = {}) {
  const { liked, toggleLike, addToQueueEnd, playNextInQueue } = usePlayer();
  const { openAddToPlaylist, pushToast, t } = useUI();
  const { navigate } = useRouter();
  const isLiked = liked.has(String(track.videoId || track.id));

  const items = [
    { label: isLiked ? t("menuRemoveLiked") : t("menuSaveLiked"), icon: <Heart size={15} fill={isLiked ? "currentColor" : "none"} />, onSelect: () => toggleLike(track) },
    { label: t("menuPlayNext"), icon: <ListMusic size={15} />, onSelect: () => playNextInQueue(track) },
    { label: t("menuAddQueue"), icon: <Plus size={15} />, onSelect: () => addToQueueEnd(track) },
    { label: t("menuAddPlaylist"), icon: <Library size={15} />, onSelect: () => openAddToPlaylist(track) },
    { divider: true },
    { label: t("menuShareSong"), icon: <Share2 size={15} />, onSelect: () => { shareTrack(track, pushToast, t); } },
    { label: t("menuCopyLink"), icon: <Copy size={15} />, onSelect: () => { navigator.clipboard?.writeText(buildShareUrl(track)); pushToast(t("linkCopied")); } },
  ];
  if (track.source !== "local" && (track.id || track.videoId || track.title)) {
    items.splice(items.length - 2, 0, { label: t("menuDownload"), icon: <Download size={15} />, onSelect: () => openDownload(track) });
  }
  if (track.artist?.id) items.push({ label: t("menuGoArtist"), icon: <Music2 size={15} />, onSelect: () => navigate("artist", { params: { id: track.artist.id } }) });
  if (track.album?.id) items.push({ label: t("menuGoAlbum"), icon: <Music2 size={15} />, onSelect: () => navigate("album", { params: { id: track.album.id } }) });
  if (opts.onRemove) { items.push({ divider: true }); items.push({ label: opts.removeLabel || t("menuRemovePlaylist"), icon: <X size={15} />, onSelect: opts.onRemove }); }
  items.track = track;
  items.removeItem = opts.onRemove ? { label: opts.removeLabel || t("menuRemovePlaylist"), onSelect: opts.onRemove } : null;
  return items;
}

export function filterExplicit(tracks, settings) {
  if (!Array.isArray(tracks)) return tracks;
  if (settings?.explicitContent !== false) return tracks;
  return tracks.filter((tr) => !tr?.explicit);
}

export function TrackRow({ track, index, list, showIndex = true, showThumb = true, showAlbum = false, onRemove, removeLabel, queueMode = "single", source = null, note = null, shuffleOverride = null }) {
  const { currentTrack, isPlaying, togglePlay, playSingle, playList, playRadio, selectQueuePosition, liked, toggleLike } = usePlayer();
  const { openContextMenu, t } = useUI();
  const { navigate } = useRouter();
  const isCurrent = currentTrack && currentTrack.id === track.id;
  const isLiked = liked.has(String(track.videoId || track.id));
  const items = useTrackMenuItems(track, { onRemove, removeLabel });
  // Di layar HP judul diberi satu baris penuh; badge Explicit + kualitas pindah ke baris artis (pola Spotify).
  const compact = useIsMobile(600);
  const explicitBadge = track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit" aria-label="Explicit">E</span> : null;

  const handlePlay = () => {
    if (isCurrent) { togglePlay(); return; }
    if (queueMode === "context" && list && list.length) { playList(list, index, source, shuffleOverride); return; }
    if (queueMode === "radio") { playRadio(track, source); return; }
    if (queueMode === "queue") { selectQueuePosition(index); return; }
    playSingle(track, source);
  };
  const handleContext = (e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, items); };

  return (
    <div className={`cosmicx-row ${isCurrent ? "is-current" : ""} ${showThumb ? "" : "is-no-thumb"}`} onContextMenu={handleContext} onPointerEnter={() => { loadTrackArtists(track); }}>
      {showIndex && (
        <div className="idx" onClick={showThumb ? undefined : handlePlay}>
          <span className="num">{index + 1}</span>
          {!showThumb && <span className="play"><Play size={13} fill="currentColor" /></span>}
          <span className="eq"><EqBars playing={isPlaying} /></span>
        </div>
      )}
      {showThumb && (
        <button className="thumb" onClick={handlePlay} aria-label={isCurrent && isPlaying ? t("pause") : t("play")}>
          <SmartCover src={track.cover} seed={track.id + track.title} size={40} radius={6} />
          <span className="hover-play">{isCurrent && isPlaying ? <Pause size={15} /> : <Play size={15} />}</span>
        </button>
      )}
      <div className="meta" onClick={handlePlay} style={{ cursor: "pointer" }}>
        <MarqueeText
          as="span" className="t" text={track.title}
          prefix={compact ? null : explicitBadge}
          snug
        />
        <span className="a-line">
        {compact && explicitBadge}
        <span className="a">
          {(track.artists?.length ? track.artists : (track.artist ? [track.artist] : [])).map((a, i, arr) => (
            <React.Fragment key={a.id || a.name || i}>
              <span
                onClick={(e) => { e.stopPropagation(); a.id && navigate("artist", { params: { id: a.id } }); }}
                style={{ cursor: a.id ? "pointer" : "default" }}
              >
                {a.name}
              </span>
              {i < arr.length - 1 ? ", " : ""}
            </React.Fragment>
          ))}
          {!track.artists?.length && !track.artist && "\u2014"}
        </span>
        </span>
        {note && <span className="row-note">{note}</span>}
      </div>
      {showAlbum && (
        <div className="col-album">
          {track.album?.id ? <span onClick={() => navigate("album", { params: { id: track.album.id } })} style={{ cursor: "pointer" }}>{track.album.title}</span> : (track.album?.title || "")}
        </div>
      )}
      <div className="right">
        <div className={`row-actions ${isLiked ? "liked" : ""}`}>
          <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={() => toggleLike(track)} aria-label={t("like")}><Heart size={15} fill={isLiked ? "currentColor" : "none"} /></button>
          <button className="cosmicx-icon-btn sm" onClick={handleContext} aria-label={t("menuMore")}><MoreHorizontal size={15} /></button>
        </div>
        <span className="dur font-mono">{formatDuration(track.duration)}</span>
      </div>
    </div>
  );
}

function EqBars({ playing }) {
  return (
    <span className="eq-bars" aria-hidden="true">
      <span style={{ animationPlayState: playing ? "running" : "paused" }} />
      <span style={{ animationPlayState: playing ? "running" : "paused" }} />
      <span style={{ animationPlayState: playing ? "running" : "paused" }} />
    </span>
  );
}

export function thumbBlur(src) {
  if (!src || typeof src !== "string") return { className: "", style: undefined };
  return { className: "has-blur", style: { "--card-thumb": `url(${JSON.stringify(src)})` } };
}

function CardTrackBase({ track, list }) {
  const { currentTrack, isPlaying, togglePlay, playSingle, playList } = usePlayer();
  const { openContextMenu } = useUI();
  const isCurrent = currentTrack && currentTrack.id === track.id;
  const items = useTrackMenuItems(track);
  const blur = thumbBlur(track.cover);
  const handlePlay = () => {
    if (isCurrent) { togglePlay(); return; }
    if (list && list.length) {
      const idx = list.findIndex((t) => t.id === track.id);
      playList(list, idx === -1 ? 0 : idx);
    } else {
      playSingle(track);
    }
  };
  return (
    <div className={`cosmicx-card ${blur.className}`} style={blur.style} onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, items); }}>
      <div className="art-wrap">
        <SmartCover src={track.cover} seed={track.id + track.title} size={140} radius={8} style={{ width: "100%", height: "auto", aspectRatio: "1 / 1" }} />
        <button className="cosmicx-card-play" onClick={handlePlay} aria-label="Putar">{isCurrent && isPlaying ? <Pause size={16} /> : <Play size={16} />}</button>
      </div>
      <MarqueeText
        as="div" className="title" text={track.title}
        prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
          snug
      />
      <div className="sub">{track.artist?.name}</div>
    </div>
  );
}

export const CardTrack = React.memo(CardTrackBase);

export function shuffleArray(arr) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function FlipList({ items, getKey, renderItem, className, as: Tag = "div" }) {
  const containerRef = useRef(null);
  const prevRectsRef = useRef(new Map());
  const animsRef = useRef(new Map());
  const firstRef = useRef(true);
  const orderKey = items.map((it) => getKey(it)).join("|");

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const nodes = Array.from(container.children);

    nodes.forEach((node) => {
      const k = node.getAttribute("data-flip-key");
      const prevAnim = animsRef.current.get(k);
      if (prevAnim) {
        prevAnim.cancel();
        animsRef.current.delete(k);
      }
    });

    const newRects = new Map();
    nodes.forEach((node) => {
      const k = node.getAttribute("data-flip-key");
      if (k != null) newRects.set(k, node.getBoundingClientRect());
    });

    if (!firstRef.current && typeof nodes[0]?.animate === "function") {
      let moved = 0;
      nodes.forEach((node) => {
        const k = node.getAttribute("data-flip-key");
        const oldRect = prevRectsRef.current.get(k);
        const newRect = newRects.get(k);
        if (!oldRect || !newRect) return;
        const dx = oldRect.left - newRect.left;
        const dy = oldRect.top - newRect.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

        const delay = Math.min(moved * 9, 160);
        const anim = node.animate(
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: "translate(0, 0)" },
          ],
          { duration: 560, delay, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" }
        );
        animsRef.current.set(k, anim);
        const clear = () => { if (animsRef.current.get(k) === anim) animsRef.current.delete(k); };
        anim.addEventListener("finish", clear);
        anim.addEventListener("cancel", clear);
        moved++;
      });
    }
    prevRectsRef.current = newRects;
    firstRef.current = false;
  }, [orderKey]);

  return (
    <Tag ref={containerRef} className={className}>
      {items.map((item, idx) => (
        <div key={getKey(item)} data-flip-key={String(getKey(item))}>
          {renderItem(item, idx)}
        </div>
      ))}
    </Tag>
  );
}

// renderContent(isClone): isi kaya (mis. dua tautan artist & album). `text` tetap wajib sebagai kunci ukur/key.
export function MarqueeText({ text, className = "", as: Tag = "span", prefix = null, suffix = null, snug = false, gap = 40, pxPerSecond = 42, always = false, onClick, style, renderContent = null }) {
  const isMobile = useIsMobile(860);
  const rowRef = useRef(null);
  const wrapRef = useRef(null);
  const trackRef = useRef(null);
  const segRef = useRef(null);
  const [overflow, setOverflow] = useState(false);
  const [duration, setDuration] = useState(10);

  useEffect(() => {
    const measure = () => {
      const wrap = wrapRef.current, seg = segRef.current;
      if (!wrap || !seg) return;
      const over = seg.scrollWidth - wrap.clientWidth > 2;
      setOverflow(over);
      if (over) setDuration(Math.max(6, (seg.scrollWidth + gap) / pxPerSecond));
    };
    measure();
    let raf = 0;
    let lastW = -1;
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; measure(); });
    };
    let ro;
    if (typeof ResizeObserver !== "undefined" && wrapRef.current) {
      ro = new ResizeObserver((entries) => {
        const w = Math.round(entries[0]?.contentRect?.width ?? -1);
        if (w === lastW) return;
        lastW = w;
        schedule();
      });
      ro.observe(wrapRef.current);
    }
    window.addEventListener("resize", schedule);
    return () => { if (raf) cancelAnimationFrame(raf); ro && ro.disconnect(); window.removeEventListener("resize", schedule); };
  }, [text, gap, pxPerSecond]);

  const animate = (isMobile || always) && overflow;

  // Hover (mouse) -> teks berhenti, tapi TIDAK mendadak: kecepatan (playbackRate) diredam halus sehingga masih
  // "melayang" sedikit sebelum diam, lalu berangsur jalan lagi saat kursor pergi. Hanya jalan saat hover/leave
  // (tidak ada loop per-frame ketika tidak ada interaksi).
  useEffect(() => {
    if (!animate) return undefined;
    const row = rowRef.current, track = trackRef.current;
    if (!row || !track || typeof track.getAnimations !== "function") return undefined;
    const STOP_TAU = 0.6, GO_TAU = 0.45; // detik: makin besar = makin panjang drift
    let target = 1, rate = 1, raf = 0, last = 0;
    const apply = () => { for (const a of track.getAnimations()) { try { a.playbackRate = rate; } catch { } } };
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const tau = target < rate ? STOP_TAU : GO_TAU;
      rate += (target - rate) * (1 - Math.exp(-dt / tau));
      if (Math.abs(target - rate) < 0.004) rate = target;
      apply();
      raf = rate === target ? 0 : requestAnimationFrame(tick);
    };
    const go = (t) => { target = t; if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
    const onEnter = (e) => { if (e.pointerType && e.pointerType !== "mouse") return; go(0); };
    const onLeave = () => go(1);
    row.addEventListener("pointerenter", onEnter);
    row.addEventListener("pointerleave", onLeave);
    try { if (row.matches(":hover")) { target = 0; rate = 0; apply(); } } catch { }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      row.removeEventListener("pointerenter", onEnter);
      row.removeEventListener("pointerleave", onLeave);
      rate = 1; apply();
    };
  }, [animate, text]);

  return (
    <Tag ref={rowRef} className={`cosmicx-marquee-row ${snug ? "is-snug " : ""}${className}`} onClick={onClick} style={style}>
      {prefix}
      <span ref={wrapRef} className={`cosmicx-marquee ${animate ? "is-scrolling" : ""}`}>
        <span
          ref={trackRef}
          className={`cosmicx-marquee-track ${animate ? "is-animating" : ""} ${always ? "is-always" : ""}`}
          style={animate ? { animationDuration: `${duration}s` } : undefined}
        >
          <span ref={segRef} className="cosmicx-marquee-seg">{renderContent ? renderContent(false) : text}</span>
          {animate && <span className="cosmicx-marquee-seg" aria-hidden="true">{renderContent ? renderContent(true) : text}</span>}
        </span>
      </span>
      {suffix}
    </Tag>
  );
}

function CardAlbumBase({ album }) {
  const { navigate } = useRouter();
  const { playList } = usePlayer();
  const { settings } = useUI();
  const compact = !!settings.compactAlbums;
  const blur = thumbBlur(album.cover);
  const handlePlay = async (e) => {
    e.stopPropagation();
    const { Api } = await import("./lib/api.js");
    const full = await Api.album(album.id);
    if (full?.tracks?.length) playList(full.tracks, 0);
  };
  return (
    <div className={`cosmicx-card ${compact ? "is-compact" : ""} ${blur.className}`} onClick={() => navigate("album", { params: { id: album.id } })} style={{ cursor: "pointer", ...blur.style }}>
      <div className="art-wrap">
        <SmartCover src={album.cover} seed={"album" + album.id + album.title} size={compact ? 96 : 220} radius={compact ? 6 : 8} style={{ width: "100%", height: "auto", aspectRatio: "1 / 1" }} />
        <button className="cosmicx-card-play" onClick={handlePlay} aria-label="Putar album"><Play size={compact ? 13 : 16} /></button>
      </div>
      <div className="title">
        {album.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
        {album.title}
      </div>
      {!compact && <div className="sub">{album.artist?.name || album.artistLine || ""}{album.releaseDate ? ` \u00b7 ${String(album.releaseDate).slice(0, 4)}` : ""}</div>}
    </div>
  );
}

export const CardAlbum = React.memo(CardAlbumBase);

function CardArtistBase({ artist }) {
  const { navigate } = useRouter();
  const { t, settings } = useUI();
  const compact = !!settings.compactArtists;
  const blur = thumbBlur(artist.image);
  if (compact) {
    return (
      <div className={`cosmicx-card cosmicx-card-artist is-compact is-row ${blur.className}`} onClick={() => navigate("artist", { params: { id: artist.id } })} style={{ cursor: "pointer", ...blur.style }}>
        <div className="art-wrap round">
          <SmartCover src={artist.image} seed={"artist" + artist.id + artist.name} size={44} radius={999} style={{ width: 44, height: 44, borderRadius: "50%" }} />
        </div>
        <div className="row-meta">
          <div className="title">{artist.name}</div>
          <div className="sub">{artist.audience || t("artistLabel")}</div>
        </div>
      </div>
    );
  }
  return (
    <div className={`cosmicx-card ${blur.className}`} onClick={() => navigate("artist", { params: { id: artist.id } })} style={{ cursor: "pointer", ...blur.style }}>
      <div className="art-wrap round">
        <SmartCover src={artist.image} seed={"artist" + artist.id + artist.name} size={180} radius={999} style={{ width: "100%", height: "100%", aspectRatio: "1 / 1", borderRadius: "50%" }} />
      </div>
      <div className="title" style={{ textAlign: "center" }}>{artist.name}</div>
      <div className="sub" style={{ textAlign: "center" }}>{artist.audience || t("artistLabel")}</div>
    </div>
  );
}

export const CardArtist = React.memo(CardArtistBase);

export function HoverRail({ children, className = "", step = 0.86 }) {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const childCount = React.Children.count(children);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdge({ start: el.scrollLeft <= 2, end: max <= 2 || el.scrollLeft >= max - 2 });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [measure, childCount]);

  const scrollBy = (dir) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * step, behavior: "smooth" });
  };

  return (
    <div className={`cosmicx-hoverrail ${className}`}>
      <button
        type="button"
        className="cosmicx-hoverrail-btn prev"
        onClick={() => scrollBy(-1)}
        disabled={edge.start}
        aria-label="Sebelumnya"
      >
        <ChevronLeft size={20} />
      </button>
      <div className="cosmicx-hoverrail-track" ref={ref}>{children}</div>
      <button
        type="button"
        className="cosmicx-hoverrail-btn next"
        onClick={() => scrollBy(1)}
        disabled={edge.end}
        aria-label="Berikutnya"
      >
        <ChevronRight size={20} />
      </button>
    </div>
  );
}

export function ToastHost({ isMobile }) {
  const { toasts } = useUI();
  if (!toasts.length) return null;
  return (
    <div className={`cosmicx-toast-host ${isMobile ? "is-mobile" : ""}`}>
      {toasts.map((t) => <div key={t.id} className="cosmicx-toast">{t.message}</div>)}
    </div>
  );
}

const trLang = (settings, id, en) => (settings?.language === "en" ? en : id);

export function PlaylistCover({ playlist, size = 48, radius = 6, className = "" }) {
  const own = playlist?.cover_thumbnail || null;
  const songs = playlist?.songs;
  const covers = useMemo(() => {
    if (own) return [];
    const seen = new Set();
    const out = [];
    for (const s of songs || []) {
      const c = s && s.cover;
      if (c && !seen.has(c)) { seen.add(c); out.push(c); if (out.length === 4) break; }
    }
    return out;
  }, [own, songs]);
  const box = { width: size, height: size, borderRadius: radius };
  if (!own && covers.length >= 4) {
    return (
      <span className={`sp-plcover is-mosaic ${className}`} style={box} aria-hidden="true">
        {covers.map((c) => <SmartCover key={c} src={c} seed={c} size={Math.ceil(size / 2)} radius={0} />)}
      </span>
    );
  }
  const src = own || covers[0] || (songs && songs[0] && songs[0].cover) || null;
  return (
    <span className={`sp-plcover ${className}`} style={box} aria-hidden="true">
      <SmartCover src={src} seed={`pl${playlist?.id}${playlist?.name}`} size={size} radius={0} />
      {!src && <Music2 className="sp-plcover-ico" size={Math.max(14, Math.round(size * 0.38))} />}
    </span>
  );
}

export function LikedCover({ size = 48, radius = 6, className = "" }) {
  return (
    <span className={`sp-plcover sp-liked-cover ${className}`} style={{ width: size, height: size, borderRadius: radius }} aria-hidden="true">
      <Heart className="sp-liked-heart" size={Math.max(14, Math.round(size * 0.42))} fill="currentColor" />
    </span>
  );
}

function usePlaylistDetails(playlists) {
  const { setPlaylistDetail } = usePlayer();
  const requestedRef = useRef(new Set());
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  useEffect(() => {
    const pending = playlists.filter((pl) => !Array.isArray(pl.songs) && !requestedRef.current.has(String(pl.id)));
    if (!pending.length) return;
    pending.forEach((pl) => requestedRef.current.add(String(pl.id)));
    (async () => {
      for (let i = 0; i < pending.length; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map((pl) =>
          Api.playlist(pl.id)
            .then((detail) => { if (aliveRef.current) setPlaylistDetail(detail); })
            .catch(() => {})
        ));
        if (!aliveRef.current) return;
      }
    })();
  }, [playlists, setPlaylistDetail]);
}

const trackKey = (x) => String(x?.videoId || x?.id);
const playlistHas = (pl, track) => (pl.songs || []).find((s) => trackKey(s) === trackKey(track) || String(s.id) === String(track.id)) || null;
const playlistCount = (pl) => (Array.isArray(pl.songs) ? pl.songs.length : (pl.song_count ?? 0));

function AddToPlaylistSheet({ targets, onClose }) {
  const { pushToast, t, settings } = useUI();
  const { playlists, addToPlaylist, removeFromPlaylist, createPlaylist, setPlaylistDetail } = usePlayer();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(() => new Set());
  const inputRef = useRef(null);
  const multi = targets.length > 1;
  const tt = (id, en) => trLang(settings, id, en);

  usePlaylistDetails(playlists);
  useEffect(() => { if (creating) inputRef.current?.focus(); }, [creating]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const first = targets[0];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? playlists.filter((pl) => (pl.name || "").toLowerCase().includes(needle)) : playlists;
  }, [playlists, q]);

  const toggle = async (pl) => {
    const key = String(pl.id);
    if (busy.has(key)) return;
    setBusy((s) => new Set(s).add(key));
    try {
      let songs = pl.songs;
      if (!Array.isArray(songs)) {
        try {
          const detail = await Api.playlist(pl.id);
          setPlaylistDetail(detail);
          songs = (detail.songs || []).map((s) => ({ id: s.video_id, videoId: s.video_id }));
        } catch { songs = []; }
      }
      const current = { ...pl, songs };
      if (multi) {
        const missing = targets.filter((tr) => !playlistHas(current, tr));
        if (!missing.length) { pushToast(tt("Semua lagu sudah ada di playlist ini", "All songs are already in this playlist")); return; }
        missing.forEach((tr) => addToPlaylist(pl.id, tr));
        return;
      }
      const existing = playlistHas(current, first);
      if (existing) {
        await removeFromPlaylist(pl.id, existing.id);
        pushToast(`${tt("Dihapus dari", "Removed from")} ${pl.name}`);
      } else {
        await addToPlaylist(pl.id, first);
      }
    } finally {
      setBusy((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  };

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const id = await createPlaylist(trimmed);
    if (id) {
      targets.forEach((tr) => addToPlaylist(id, tr));
      onClose();
    }
  };

  return (
    <div className="sp-atp-backdrop" onClick={onClose} role="presentation">
      <div className="sp-atp" role="dialog" aria-modal="true" aria-label={tt("Simpan ke playlist", "Save to playlist")} onClick={(e) => e.stopPropagation()}>
        <span className="sp-atp-grab" aria-hidden="true" />
        <div className="sp-atp-head">
          <div className="sp-atp-title">{tt("Simpan ke playlist", "Save to playlist")}</div>
          <button className="sp-icon-btn" onClick={onClose} aria-label={t("close")}><X size={18} /></button>
        </div>

        <div className="sp-atp-track">
          {multi ? (
            <span className="sp-plcover sp-atp-multi" style={{ width: 44, height: 44, borderRadius: 6 }}><ListPlus size={20} /></span>
          ) : (
            <span className="sp-plcover" style={{ width: 44, height: 44, borderRadius: 6 }}>
              <SmartCover src={first?.cover} seed={`${first?.id}${first?.title}`} size={44} radius={0} />
            </span>
          )}
          <div className="sp-atp-track-meta">
            <div className="t">{multi ? `${targets.length} ${t("songsCount")}` : first?.title}</div>
            {!multi && <div className="s">{first?.artist?.name || ""}</div>}
          </div>
        </div>

        {playlists.length > 5 && (
          <div className="sp-atp-search">
            <Search size={16} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tt("Cari playlist", "Find a playlist")} />
            {q && <button className="sp-icon-btn sm" onClick={() => setQ("")} aria-label={t("clear")}><X size={14} /></button>}
          </div>
        )}

        <div className="sp-atp-list cosmicx-scroll">
          {creating ? (
            <div className="sp-atp-create">
              <span className="sp-plcover sp-atp-plus" style={{ width: 48, height: 48, borderRadius: 6 }}><Plus size={22} /></span>
              <input
                ref={inputRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={80}
                placeholder={t("newPlaylistNamePlaceholder")}
                onKeyDown={(e) => { if (e.key === "Enter") handleCreate(); if (e.key === "Escape") { e.stopPropagation(); setCreating(false); } }}
              />
              <button className="sp-pill-btn primary" onClick={handleCreate} disabled={!name.trim()}>{tt("Buat", "Create")}</button>
            </div>
          ) : (
            <button className="sp-atp-row sp-atp-new" onClick={() => setCreating(true)}>
              <span className="sp-plcover sp-atp-plus" style={{ width: 48, height: 48, borderRadius: 6 }}><Plus size={22} /></span>
              <span className="sp-atp-meta"><span className="t">{t("newPlaylist")}</span></span>
            </button>
          )}

          {shown.map((pl) => {
            const has = Array.isArray(pl.songs) ? targets.every((tr) => !!playlistHas(pl, tr)) : false;
            return (
              <button key={pl.id} className={`sp-atp-row ${has ? "is-on" : ""}`} onClick={() => toggle(pl)} aria-pressed={has} disabled={busy.has(String(pl.id))}>
                <PlaylistCover playlist={pl} size={48} radius={6} />
                <span className="sp-atp-meta">
                  <span className="t">{pl.name}</span>
                  <span className="s">{playlistCount(pl)} {t("songsCount")}</span>
                </span>
                <span className={`sp-atp-check ${has ? "on" : ""}`} aria-hidden="true">{has && <Check size={14} strokeWidth={3} />}</span>
              </button>
            );
          })}

          {!playlists.length && !creating && <div className="sp-atp-empty">{t("noPlaylistsYet")}</div>}
          {!!playlists.length && !shown.length && <div className="sp-atp-empty">{tt("Playlist tidak ditemukan", "No playlists found")}</div>}
        </div>

        <div className="sp-atp-foot">
          <button className="sp-pill-btn primary wide" onClick={onClose}>{tt("Selesai", "Done")}</button>
        </div>
      </div>
    </div>
  );
}

export function AddToPlaylistModal() {
  const { addToPlaylistTarget, closeAddToPlaylist } = useUI();
  if (!addToPlaylistTarget) return null;
  const targets = Array.isArray(addToPlaylistTarget) ? addToPlaylistTarget : [addToPlaylistTarget];
  if (!targets.length) return null;
  return <AddToPlaylistSheet targets={targets} onClose={closeAddToPlaylist} />;
}

export function ConfirmDialog(
  { open, title, message, confirmLabel, cancelLabel, danger = true, onConfirm, onCancel }
) {
  const { t } = useUI();
  if (!open) return null;
  return (
    <div className="cosmicx-modal-backdrop" onClick={onCancel}>
      <div className="cosmicx-modal cosmicx-confirm-modal" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true">
        <div className="cosmicx-confirm-icon"><AlertTriangle size={22} color="var(--berry)" /></div>
        <div className="cosmicx-modal-title">{title}</div>
        {message && <p className="cosmicx-confirm-msg">{message}</p>}
        <div className="cosmicx-confirm-actions">
          <button className="cosmicx-btn-ghost" onClick={onCancel}>{cancelLabel || t("cancel")}</button>
          <button className={`cosmicx-btn-primary ${danger ? "danger" : ""}`} onClick={onConfirm}>{confirmLabel || t("confirmDeleteDefault")}</button>
        </div>
      </div>
    </div>
  );
}

export function SkeletonTrackRow() {
  return (
    <div className="cosmicx-skel-row">
      <div className="cosmicx-skel-thumb cosmicx-skeleton" />
      <div className="cosmicx-skel-lines">
        <div className="cosmicx-skel-line w60 cosmicx-skeleton" />
        <div className="cosmicx-skel-line w35 cosmicx-skeleton" />
      </div>
    </div>
  );
}
export function SkeletonList({ count = 8 }) {
  return <div>{Array.from({ length: count }).map((_, i) => <SkeletonTrackRow key={i} />)}</div>;
}

export function SkeletonHeroPage({ round = false, rows = 6 }) {
  return (
    <div className="cosmicx-view-enter cosmicx-skel-hero-page">
      <div className="cosmicx-hero">
        <div className={`cosmicx-skel-hero-art cosmicx-skeleton ${round ? "round" : ""}`} />
        <div className="cosmicx-hero-meta" style={{ flex: 1, minWidth: 0 }}>
          <div className="cosmicx-skel-line w35 cosmicx-skeleton" style={{ height: 12, marginBottom: 14 }} />
          <div className="cosmicx-skel-line cosmicx-skeleton" style={{ height: 30, width: "70%", marginBottom: 10 }} />
          <div className="cosmicx-skel-line w35 cosmicx-skeleton" style={{ height: 12 }} />
        </div>
      </div>
      <div className="cosmicx-hero-actions">
        <div className="cosmicx-skeleton" style={{ width: 52, height: 52, borderRadius: "50%" }} />
        <div className="cosmicx-skeleton" style={{ width: 90, height: 36, borderRadius: "var(--radius-pill, 999px)" }} />
      </div>
      <SkeletonList count={rows} />
    </div>
  );
}

export function TransportButtons({ big = false, minimal = false, variant = "default" }) {
  const { isPlaying, togglePlay, next, prev, shuffle, toggleShuffle, repeat, cycleRepeat, currentTrack, room } = usePlayer();
  const { authUser, t } = useUI();
  const [pulse, setPulse] = useState(null);
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;
  const PrevIcon = variant === "apple" ? Rewind : SkipBack;
  const NextIcon = variant === "apple" ? FastForward : SkipForward;
  const isHost = !room || !authUser || room.hostId === authUser.id;
  const controlLocked = room && room.hostOnlyControl && !isHost;
  const handlePrev = () => { prev(); setPulse("prev"); };
  const handleNext = () => { next(false); setPulse("next"); };
  const clearPulse = () => setPulse(null);
  return (
    <div className="cosmicx-transport-btns">
      {!minimal && <button className={`cosmicx-icon-btn ${shuffle ? "active" : ""}`} onClick={toggleShuffle} aria-label={t("shuffle")} aria-pressed={shuffle} disabled={!!room || !currentTrack}><Shuffle size={big ? 18 : 16} /></button>}
      <button className={`cosmicx-icon-btn skip-prev ${pulse === "prev" ? "is-pulsing" : ""}`} onClick={handlePrev} onAnimationEnd={clearPulse} disabled={!currentTrack || controlLocked} aria-label={t("previous")}><PrevIcon size={big ? 22 : 18} fill="currentColor" /></button>
      <button className="cosmicx-play-btn" onClick={togglePlay} disabled={!currentTrack || controlLocked} aria-label={isPlaying ? t("pause") : t("play")}>
        {isPlaying ? <Pause size={big ? 24 : 16} fill="currentColor" /> : <Play size={big ? 24 : 16} fill="currentColor" />}
      </button>
      <button className={`cosmicx-icon-btn skip-next ${pulse === "next" ? "is-pulsing" : ""}`} onClick={handleNext} onAnimationEnd={clearPulse} disabled={!currentTrack || controlLocked} aria-label={t("next")}><NextIcon size={big ? 22 : 18} fill="currentColor" /></button>
      {!minimal && <button className={`cosmicx-icon-btn ${repeat !== "off" ? "active" : ""}`} onClick={cycleRepeat} aria-label={t("repeat")} aria-pressed={repeat !== "off"} disabled={!!room || !currentTrack}><RepeatIcon size={big ? 18 : 16} /></button>}
    </div>
  );
}

/* ===== Menu "..." di player bar (View Credits / Share / Copy Link / Copy Embed Code) ===== */
const AM_PMENU_W = 214;
const amIcon = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
const AmIconInfo = () => (<svg {...amIcon}><circle cx="12" cy="12" r="9.2" /><path d="M12 11v5.2" /><circle cx="12" cy="7.9" r=".6" fill="currentColor" /></svg>);
const AmIconShare = () => (<svg {...amIcon}><path d="M8.2 10.2H7a1.8 1.8 0 0 0-1.8 1.8v6.6A1.8 1.8 0 0 0 7 20.4h10a1.8 1.8 0 0 0 1.8-1.8V12a1.8 1.8 0 0 0-1.8-1.8h-1.2" /><path d="M12 14.6V3.6" /><path d="m8.6 6.8 3.4-3.4 3.4 3.4" /></svg>);
const AmIconLink = () => (<svg {...amIcon}><path d="M10.2 13.8a4.4 4.4 0 0 0 6.2 0l3.1-3.1a4.4 4.4 0 0 0-6.2-6.2l-1 1" /><path d="M13.8 10.2a4.4 4.4 0 0 0-6.2 0l-3.1 3.1a4.4 4.4 0 0 0 6.2 6.2l1-1" /></svg>);
const AmIconCode = () => (<svg {...amIcon}><path d="m7.4 8-4 4 4 4" /><path d="m16.6 8 4 4-4 4" /><path d="m13.6 5.2-3.2 13.6" /></svg>);
const AmIconUpgrade = () => (<svg {...amIcon}><path d="M12 3.5l1.8 4.7 4.7 1.8-4.7 1.8-1.8 4.7-1.8-4.7-4.7-1.8 4.7-1.8z" /><path d="M18.2 16.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" /></svg>);

function buildEmbedCode(track) {
  const url = buildShareUrl(track);
  const title = String(track.title || "").replace(/"/g, "&quot;");
  return `<iframe src="${url}" title="${title}" width="100%" height="175" frameborder="0" allow="autoplay; encrypted-media" style="border-radius:10px;overflow:hidden"></iframe>`;
}

function PlayerMoreMenu({ track, upgrade }) {
  const { t, openCredits, pushToast } = useUI();
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const open = !!pos;
  const close = useCallback(() => setPos(null), []);

  useEffect(() => { setPos(null); }, [track?.id]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setPos(null);
    };
    const onKey = (e) => { if (e.key === "Escape") setPos(null); };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open, close]);

  const toggle = (e) => {
    e.stopPropagation();
    if (open) { close(); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    // pill ada di bawah layar, jadi menu membuka ke atas
    const left = clamp(r.right - AM_PMENU_W + 22, 8, window.innerWidth - AM_PMENU_W - 8);
    setPos({ left, bottom: window.innerHeight - r.top + 10 });
  };
  const copy = (text, msgKey, fallback) => {
    try { navigator.clipboard?.writeText(text); } catch {}
    pushToast(t(msgKey, fallback));
  };
  const items = track ? [
    ...(upgrade?.actionVisible ? [{
      key: "upgrade",
      label: upgrade.actionLabel,
      disabled: upgrade.isRunning,
      icon: upgrade.isRunning ? <RefreshCw size={15} className="cx-up-spin" /> : upgrade.isRetry ? <RefreshCw size={15} /> : <AmIconUpgrade />,
      run: () => upgrade.trigger(pushToast),
    }] : []),
    ...(track.source !== "local" ? [{ label: t("menuDownload"), icon: <Download size={15} />, run: () => openDownload(track) }] : []),
    { label: t("menuViewCredits", "View Credits"), icon: <AmIconInfo />, run: () => openCredits(track) },
    { label: t("menuShareShort", "Share"), icon: <AmIconShare />, run: () => { shareTrack(track, pushToast, t); } },
    { label: t("menuCopyLinkShort", "Copy Link"), icon: <AmIconLink />, run: () => copy(buildShareUrl(track), "linkCopied", "Link copied") },
    { label: t("menuCopyEmbed", "Copy Embed Code"), icon: <AmIconCode />, run: () => copy(buildEmbedCode(track), "embedCopied", "Embed code copied") },
  ] : [];

  return (
    <>
      <button
        ref={btnRef} type="button" className={`cosmicx-icon-btn sm am-more-btn ${open ? "is-open" : ""}`}
        onClick={toggle} disabled={!track}
        aria-haspopup="menu" aria-expanded={open}
        aria-label={t("moreOptions", "More options")} title={t("moreOptions", "More options")}
      ><MoreHorizontal size={17} /></button>
      {open && createPortal(
        <div ref={menuRef} className="am-pmenu" role="menu" style={{ left: pos.left, bottom: pos.bottom, width: AM_PMENU_W }}>
          {items.map((it) => (
            <button key={it.key || it.label} type="button" role="menuitem" className="am-pmenu-item" disabled={it.disabled} onClick={() => { close(); it.run(); }}>
              <span className="lbl">{it.label}</span>
              <span className="ico">{it.icon}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

export function PlayerBar({ onOpenNowPlaying, onOpenFullscreen }) {
  const { currentTrack, isPreviewClip, loadingAudio, isPlaying, upNext } = usePlayer();
  const { navigate } = useRouter();
  const {
    mobileQueueOpen, openMobileQueue, closeMobileQueue, t, settings, pushToast,
  } = useUI();
  const up = useFlacUpgrade(!isPreviewClip ? currentTrack : null, settings.language === "en" ? "en" : "id");
  const showUpgrade = !!(currentTrack && !isPreviewClip && up.actionVisible);
  const { registerFill, registerThumb, getRatio, onSeekRatio, currentTime, duration } = useScrubberBinding();
  const playFailed = !!useActivePlaybackError();

  const handleQueueClick = () => { if (mobileQueueOpen) closeMobileQueue(); else openMobileQueue(); };

  const nextUpTrack = upNext?.[0];
  useEffect(() => {
    if (!settings.animatedArtwork || settings.reducedMotion) return;
    if (!nextUpTrack?.title) return;
    const id = setTimeout(() => prefetchAnimatedArtwork(nextUpTrack.title, nextUpTrack.artist?.name), 1500);
    return () => clearTimeout(id);
  }, [nextUpTrack?.title, nextUpTrack?.artist?.name, settings.animatedArtwork, settings.reducedMotion]);
  const openFull = onOpenFullscreen || onOpenNowPlaying;
  const handleDisplayClick = (e) => {
    if (!currentTrack || !openFull) return;
    if (e.target.closest("button, a, .cosmicx-scrubber-row, .meta .a")) return;
    openFull();
  };
  const albumTitle = currentTrack ? (currentTrack.album?.title || currentTrack.albumTitle || "") : "";
  const artistLine = currentTrack ? [currentTrack.artist?.name, albumTitle].filter(Boolean).join(" \u2014 ") : "";
  // Artist dan album masing-masing tautan sendiri (klik artist -> halaman artist, klik album -> halaman album).
  const subParts = currentTrack ? [
    currentTrack.artist?.name && {
      key: "artist", label: currentTrack.artist.name,
      go: currentTrack.artist.id ? () => navigate("artist", { params: { id: currentTrack.artist.id } }) : null,
    },
    albumTitle && {
      key: "album", label: albumTitle,
      go: currentTrack.album?.id ? () => navigate("album", { params: { id: currentTrack.album.id } }) : null,
    },
  ].filter(Boolean) : [];
  const remaining = Math.max(0, (duration || 0) - (currentTime || 0));

  const refract = supportsRefraction();
  const barRef = useRef(null);
  const [lg, setLg] = useState("off");
  useEffect(() => {
    const el = barRef.current;
    if (!refract || !el) { setLg("off"); return undefined; }
    let tm = 0;
    const regen = () => {
      const flt = el.querySelector("#lg-player");
      const w = el.offsetWidth, h = el.offsetHeight;
      if (!flt || w < 8 || h < 8) return;
      const r = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 40;
      applyLiquidFilter(flt, w, h, r);
      setLg("ready");
    };
    regen();
    const onSize = () => {
      clearTimeout(tm);
      tm = setTimeout(regen, 120);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onSize) : null;
    if (ro) ro.observe(el); else onSize();
    return () => { clearTimeout(tm); if (ro) ro.disconnect(); };
  }, [refract, settings.liquidGlass]);

  return (
    <div ref={barRef} className={`cosmicx-player ${isPlaying ? "is-playing" : ""} ${lg === "ready" ? "lg-ready" : ""}`}>
      {refract && <LiquidGlassDefs ids={LG_PLAYER_IDS} />}
      <GlassLayers />
      <div className="cosmicx-player-transport">
        <TransportButtons />
      </div>
      <div className={`cosmicx-player-display am-display ${currentTrack ? "is-clickable" : ""} ${showUpgrade ? "has-upgrade" : ""}`} onClick={handleDisplayClick}>
        <div className={`now am-info ${currentTrack ? "" : "is-empty"}`}>
          {currentTrack ? (
            <>
              <span
                className={`cosmicx-player-cover ${settings.cdCoverSpin ? "cd-spin" : ""} ${settings.noRoundCover ? "no-round" : ""}`}
                role="button" tabIndex={0} aria-label={settings.language === "en" ? "Open now playing" : "Buka sedang diputar"}
                onKeyDown={(e) => { if (e.key === "Enter") openFull?.(); }}
              >
                <SmartCover src={currentTrack.cover} seed={currentTrack.id + currentTrack.title} size={34} radius={settings.noRoundCover ? 0 : 4} />
              </span>
              <div className="meta">
                <MarqueeText
                  as="span" className="t" text={currentTrack.title} always
                  prefix={currentTrack.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
                />
                {playFailed ? (
                  <PlaybackErrorInline className="a" />
                ) : (
                  <MarqueeText
                    as="span" className="a" text={artistLine} always
                    renderContent={(clone) => subParts.map((p, i) => (
                      <span key={p.key}>
                        {i > 0 && <span className="am-sep"> {"\u2014"} </span>}
                        {p.go ? (
                          <button
                            type="button" className="am-link" tabIndex={clone ? -1 : 0}
                            onClick={(e) => { e.stopPropagation(); p.go(); }}
                          >{p.label}</button>
                        ) : p.label}
                      </span>
                    ))}
                  />
                )}
              </div>
              {isPreviewClip && <span className="am-preview">{t("playerPreviewBadge", "Preview")}</span>}
            </>
          ) : (
            <CosmicxLogo size={22} className="cosmicx-player-empty-logo" />
          )}
        </div>
        {currentTrack && (
          <>
            {showUpgrade && (
              <button
                type="button"
                className="cosmicx-icon-btn sm am-upgrade-btn"
                disabled={up.isRunning}
                onClick={(e) => { e.stopPropagation(); up.trigger(pushToast); }}
                aria-label={up.actionLabel}
                title={up.actionLabel}
              >
                {up.isRunning ? <RefreshCw size={15} className="cx-up-spin" /> : up.isRetry ? <RefreshCw size={15} /> : <Sparkles size={16} />}
              </button>
            )}
            <PlayerMoreMenu track={currentTrack} upgrade={!isPreviewClip ? up : null} />
            <span className="am-time left font-mono">{loadingAudio || playFailed ? "\u2013\u2013" : formatTime(currentTime)}</span>
            <span className="am-time right font-mono">{loadingAudio || playFailed ? "\u2013\u2013" : `-${formatTime(remaining)}`}</span>
            <div className="cosmicx-scrubber-row">
              <Scrubber
                getRatio={getRatio} onSeekRatio={onSeekRatio} registerFill={registerFill} registerThumb={registerThumb} loading={loadingAudio}
                waveformSeed={settings.waveformSeekbar ? String(currentTrack.id || currentTrack.title || "") : null}
              />
            </div>
          </>
        )}
      </div>
      <div className="cosmicx-player-right">
        <button className={`cosmicx-icon-btn sm ${mobileQueueOpen ? "active" : ""}`} onClick={handleQueueClick} aria-label={t("lyricsQueueBtn")} aria-pressed={mobileQueueOpen} title={t("lyricsQueueBtn")}><ListMusic size={17} /></button>
        <VolumeControl popover />
      </div>
    </div>
  );
}

export function MiniPlayer({ onExpand }) {
  const { currentTrack, isPlaying, togglePlay, next, loadingAudio, registerProgressEl, liked, toggleLike } = usePlayer();
  const { t, settings } = useUI();
  const palette = useCoverPalette(currentTrack?.cover, null);
  const playFailed = !!useActivePlaybackError();
  const miniRef = useRef(null);
  const fillCleanupRef = useRef(null);
  const registerFill = useCallback((el) => {
    fillCleanupRef.current?.();
    fillCleanupRef.current = el ? registerProgressEl(el, "width") : null;
  }, [registerProgressEl]);
  const justDragged = useRef(false);
  const handleExpand = () => onExpand?.();
  const handleClick = () => { if (justDragged.current) return; handleExpand(); };
  const handleDragEnd = useCallback(() => {
    justDragged.current = true;
    setTimeout(() => { justDragged.current = false; }, 120);
    sheetPeekEnd();
  }, []);
  const swipe = useVerticalSwipe({
    active: !!currentTrack, direction: "up", onTrigger: handleExpand, dragRef: miniRef,
    threshold: 56, velocityThreshold: 0.32, moveSelf: false,
    onDragStart: sheetPeekStart, onDragMove: sheetPeekMove, onDragEnd: handleDragEnd,
  });
  if (!currentTrack) return null;
  const isLiked = liked.has(String(currentTrack.videoId || currentTrack.id));
  const tint = Array.isArray(palette) && palette[0] ? palette[0] : null;
  return (
    <div
      className={`sp-mini ${isPlaying ? "is-playing" : ""}`} ref={miniRef} onClick={handleClick} role="button" tabIndex={0} aria-label={t("openNowPlaying")}
      style={tint ? { "--mini-tint": tint } : undefined}
      onPointerDown={swipe.onPointerDown} onPointerMove={swipe.onPointerMove} onPointerUp={swipe.onPointerUp} onPointerCancel={swipe.onPointerCancel}
    >
      <span key={`c-${currentTrack.id}`} className={`sp-mini-cover ${settings.noRoundCover ? "no-round" : ""}`}>
        <SmartCover src={currentTrack.cover} seed={currentTrack.id + currentTrack.title} size={44} radius={0} />
      </span>
      <div key={`m-${currentTrack.id}`} className="sp-mini-meta">
        <div className="t-row">
          {currentTrack.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
          <span className="t">{currentTrack.title}</span>
        </div>
        {playFailed ? <PlaybackErrorInline className="a" /> : <span className="a">{currentTrack.artist?.name}</span>}
      </div>
      <div className="sp-mini-actions">
        <button
          className={`sp-mini-btn ${isLiked ? "is-liked" : ""}`}
          onClick={(e) => { e.stopPropagation(); toggleLike(currentTrack); }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={isLiked ? t("unlike", "Hapus dari disukai") : t("like", "Sukai")} aria-pressed={isLiked}
        >
          <Heart size={22} fill={isLiked ? "currentColor" : "none"} />
        </button>
        <button
          className="sp-mini-btn play"
          onClick={(e) => { e.stopPropagation(); togglePlay(); }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={isPlaying ? t("pause") : t("play")}
        >
          <span key={isPlaying ? "pause" : "play"} className="cosmicx-swap-icon">
            {isPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" />}
          </span>
        </button>
        <button
          className="sp-mini-btn"
          onClick={(e) => { e.stopPropagation(); next(false); }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={t("next")}
        ><SkipForward size={22} fill="currentColor" /></button>
      </div>
      <div className={`sp-mini-progress ${loadingAudio ? "is-loading" : ""}`} aria-hidden="true">
        <span className="fill" ref={registerFill} />
      </div>
    </div>
  );
}

export function MobileNowPlayingIconRow({ lyricsActive, onToggleLyrics, lyricsDisabled, onOpenQueue, pill = false }) {
  const { t, pushToast } = useUI();
  const { shuffle, toggleShuffle, repeat, cycleRepeat, room } = usePlayer();
  const RepeatIcon = repeat === "one" ? Repeat1 : Repeat;
  const handleAirplay = () => pushToast(t("airplayUnavailable", "Output perangkat tidak tersedia di browser"));
  const airplayBtn = <button className="cosmicx-icon-btn" onClick={handleAirplay} aria-label="AirPlay"><Airplay size={18} /></button>;
  const modePill = (
    <div className="cosmicx-sheet-pill">
      <button className={`cosmicx-icon-btn ${shuffle ? "active" : ""}`} onClick={toggleShuffle} aria-label={t("shuffle")} aria-pressed={shuffle} disabled={!!room}><Shuffle size={18} /></button>
      <button className={`cosmicx-icon-btn ${repeat !== "off" ? "active" : ""}`} onClick={cycleRepeat} aria-label={t("repeat")} aria-pressed={repeat !== "off"} disabled={!!room}><RepeatIcon size={18} /></button>
    </div>
  );
  return (
    <div className="cosmicx-sheet-icon-row">
      <button
        className={`cosmicx-icon-btn ${lyricsActive ? "active" : ""}`}
        onClick={onToggleLyrics}
        disabled={lyricsDisabled}
        aria-label={t("lyrics")}
        title={lyricsDisabled ? t("lyricsUnavailable") : t("lyrics")}
      >
        <MessageSquareQuote size={18} />
      </button>
      {pill ? modePill : airplayBtn}
      <button className="cosmicx-icon-btn" onClick={onOpenQueue} aria-label={t("openQueue")}><ListMusic size={18} /></button>
    </div>
  );
}

const HERO_FLIP_MS = 520;

function useHeroFlip(mode, targets) {
  const firstRects = useRef(null);
  const cleanupTimer = useRef(null);

  const resetStyles = () => {
    targets.forEach(({ ref }) => {
      const el = ref.current;
      if (!el) return;
      el.style.transition = "";
      el.style.transform = "";
      el.style.transformOrigin = "";
      el.style.backfaceVisibility = "";
      el.style.willChange = "";
    });
  };

  const capture = () => {
    const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) { firstRects.current = null; return; }
    const rects = targets.map(({ ref }) => (ref.current ? ref.current.getBoundingClientRect() : null));
    targets.forEach(({ ref }) => {
      const el = ref.current;
      if (!el) return;
      el.style.willChange = "transform";
      el.style.backfaceVisibility = "hidden";
    });
    firstRects.current = rects;
  };

  useLayoutEffect(() => {
    const firstRectsList = firstRects.current;
    firstRects.current = null;
    if (!firstRectsList) return undefined;
    const endHeavy = beginHeavyTransition(HERO_FLIP_MS + 200);
    const plans = [];
    targets.forEach(({ ref, uniform }, i) => {
      const el = ref.current;
      const firstRect = firstRectsList[i];
      if (!el || !firstRect || !firstRect.width || !firstRect.height) return;
      const last = el.getBoundingClientRect();
      if (!last.width || !last.height) return;
      const sy = firstRect.height / last.height;
      plans.push({
        el,
        dx: firstRect.left - last.left,
        dy: firstRect.top - last.top,
        sx: uniform ? sy : firstRect.width / last.width,
        sy,
      });
    });

    if (!plans.length) { resetStyles(); endHeavy(); return undefined; }
    plans.forEach(({ el, dx, dy, sx, sy }) => {
      el.style.transition = "none";
      el.style.transformOrigin = "top left";
      el.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    });
    void plans[0].el.offsetWidth;
    plans.forEach(({ el }) => {
      el.style.transition = `transform ${HERO_FLIP_MS}ms cubic-bezier(.22,.85,.32,1)`;
      el.style.transform = "translate(0px, 0px) scale(1, 1)";
    });

    clearTimeout(cleanupTimer.current);
    cleanupTimer.current = setTimeout(() => { resetStyles(); endHeavy(); }, HERO_FLIP_MS + 40);

    return () => { clearTimeout(cleanupTimer.current); endHeavy(); };
  }, [mode]);

  return capture;
}

function useDominantColor(src) {
  const [color, setColor] = useState(null);
  useEffect(() => {
    if (!src) { setColor(null); return; }
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!alive) return;
      try {
        const canvas = document.createElement("canvas");
        const size = 24;
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let r = 0, g = 0, b = 0, n = 0;
        for (let i = 0; i < data.length; i += 4) {
          const alpha = data[i + 3];
          if (alpha < 32) continue;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
        }
        if (!n) return;
        r = Math.round(r / n); g = Math.round(g / n); b = Math.round(b / n);
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const boost = max - min < 28 ? 1.25 : 1.08;
        const cl = (v) => Math.max(0, Math.min(255, Math.round(128 + (v - 128) * boost)));
        if (alive) setColor(`rgb(${cl(r)}, ${cl(g)}, ${cl(b)})`);
      } catch {  }
    };
    img.onerror = () => {};
    img.src = src;
    return () => { alive = false; };
  }, [src]);
  return color;
}

function useTilt({ enabled, distance = 10, speed = 240 }) {
  const ref = useRef(null);
  const [style, setStyle] = useState({});
  const onMove = useCallback((e) => {
    if (!enabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    setStyle({
      transform: `perspective(700px) rotateX(${(-py * distance).toFixed(2)}deg) rotateY(${(px * distance).toFixed(2)}deg) scale3d(1.02,1.02,1.02)`,
      transition: `transform ${Math.max(30, speed / 8)}ms ease-out`,
    });
  }, [enabled, distance, speed]);
  const onLeave = useCallback(() => {
    if (!enabled) return;
    setStyle({ transform: "perspective(700px) rotateX(0deg) rotateY(0deg) scale3d(1,1,1)", transition: `transform ${speed}ms ease` });
  }, [enabled, speed]);
  useEffect(() => { if (!enabled) setStyle({}); }, [enabled]);
  return { ref, style, onMove, onLeave };
}
function themeColorSet() {
  if (typeof window === "undefined") return ["#B5B5B5", "#E6E6E6", "#FFFFFF"];
  const cs = getComputedStyle(document.body);
  const pick = (name, fallback) => (cs.getPropertyValue(name) || "").trim() || fallback;
  return [
    pick("--artist-accent", pick("--ink-dim", "#A6A6A6")),
    pick("--accent", "#E6E6E6"),
    pick("--accent-strong", "#FFFFFF"),
  ];
}

const VISUALIZER_COLOR_SETS = {
  auto: null,
  ocean: ["#4fa3e3", "#7fd3ff", "#dfe9f5"],
  martian: ["#e36f4f", "#ffb27f", "#f5ded0"],
  sunset: ["#e35f8a", "#ffb27f", "#fff0d6"],
  kaleido: ["#a78bfa", "#f472b6", "#7fd1e6"],
};

export function VisualizerCanvas({ style, mode = "solid", sensitivity = 60, brightness = 100, preset = "auto", height = 220, running = true }) {
  const { getAnalyser, isPlaying } = usePlayer();
  const canvasRef = useRef(null);
  const rafRef = useRef(null);
  const phaseRef = useRef(0);
  const historyRef = useRef([]);
  const heavyRef = useRef(isHeavyTransition());

  useEffect(() => subscribeHeavyTransition((active) => { heavyRef.current = active; }), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (!running) return undefined;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return undefined;
    const dpr = Math.min(isLowEndDevice() ? 1 : 2, window.devicePixelRatio || 1);
    const colors = VISUALIZER_COLOR_SETS[preset] || themeColorSet();
    const sens = Math.max(0.1, sensitivity / 60);
    const bright = Math.max(0.2, brightness / 100);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, rect.width * dpr);
      canvas.height = Math.max(1, rect.height * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    let freqBuf = null;
    let timeBuf = null;

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      if (heavyRef.current) return;
      try {
        drawFrame();
      } catch (err) {
        console.error("visualizer draw error:", err);
        cancelAnimationFrame(rafRef.current);
      }
    };
    const drawFrame = () => {
      const w = canvas.width, h = canvas.height;
      const analyser = getAnalyser?.();
      let freq = null, time = null;
      if (analyser) {
        const bins = analyser.frequencyBinCount;
        if (!freqBuf || freqBuf.length !== bins) {
          freqBuf = new Uint8Array(bins);
          timeBuf = new Uint8Array(bins);
        }
        freq = freqBuf;
        time = timeBuf;
        analyser.getByteFrequencyData(freq);
        analyser.getByteTimeDomainData(time);
      }
      const active = isPlaying && analyser;
      phaseRef.current += 0.02;

      ctx2d.clearRect(0, 0, w, h);
      if (mode === "solid") {
        ctx2d.fillStyle = "rgba(10,12,8,1)";
        ctx2d.fillRect(0, 0, w, h);
      }
      ctx2d.globalAlpha = bright;

      if (style === "lcd") {
        const bars = 32;
        const gap = w / bars;
        for (let i = 0; i < bars; i++) {
          const v = active ? (freq[Math.floor((i / bars) * freq.length)] / 255) : 0.06 + 0.03 * Math.sin(phaseRef.current + i);
          const barH = Math.min(h, v * h * sens);
          ctx2d.fillStyle = colors[i % colors.length];
          const segH = h / 22;
          const segs = Math.floor(barH / segH);
          for (let s = 0; s < segs; s++) {
            ctx2d.fillRect(i * gap + gap * 0.15, h - (s + 1) * segH + segH * 0.15, gap * 0.7, segH * 0.7);
          }
        }
      } else if (style === "pixels") {
        const cols = 24, rows = 14;
        const cw = w / cols, ch = h / rows;
        for (let x = 0; x < cols; x++) {
          const v = active ? (freq[Math.floor((x / cols) * freq.length)] / 255) : 0.15 + 0.1 * Math.sin(phaseRef.current + x * 0.5);
          const litRows = Math.floor(v * rows * sens);
          for (let y = 0; y < rows; y++) {
            const lit = y >= rows - litRows;
            ctx2d.fillStyle = lit ? colors[(x + y) % colors.length] : "rgba(255,255,255,.04)";
            ctx2d.fillRect(x * cw + cw * 0.08, y * ch + ch * 0.08, cw * 0.84, ch * 0.84);
          }
        }
      } else if (style === "particles") {
        const n = 60;
        for (let i = 0; i < n; i++) {
          const bin = active ? freq[Math.floor((i / n) * freq.length)] / 255 : 0.15;
          const angle = (i / n) * Math.PI * 2 + phaseRef.current * 0.3;
          const r = (h * 0.15) + bin * h * 0.35 * sens;
          const cx = w / 2 + Math.cos(angle) * r;
          const cy = h / 2 + Math.sin(angle) * r;
          ctx2d.fillStyle = colors[i % colors.length];
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, 2 + bin * 6 * sens, 0, Math.PI * 2);
          ctx2d.fill();
        }
      } else if (style === "unknown") {
        const rows = 10;
        historyRef.current.unshift(time ? Array.from(time) : new Array(64).fill(128));
        if (historyRef.current.length > rows) historyRef.current.length = rows;
        historyRef.current.forEach((row, ri) => {
          ctx2d.beginPath();
          const yBase = h * (0.25 + (ri / rows) * 0.6);
          const step = w / row.length;
          row.forEach((v, i) => {
            const amp = active ? ((v - 128) / 128) * h * 0.18 * sens : 0.01 * Math.sin(phaseRef.current + i * 0.3) * h;
            const x = i * step, y = yBase - amp - ri * (h * 0.02);
            if (i === 0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
          });
          ctx2d.strokeStyle = `rgba(255,255,255,${0.9 - ri * 0.07})`;
          ctx2d.lineWidth = 1.4;
          ctx2d.stroke();
        });
      } else if (style === "butterchurn") {
        const blobs = 5;
        for (let i = 0; i < blobs; i++) {
          const bin = active ? freq[Math.floor((i / blobs) * freq.length)] / 255 : 0.2;
          const ang = phaseRef.current * (0.4 + i * 0.15) + i;
          const cx = w / 2 + Math.cos(ang) * w * 0.22;
          const cy = h / 2 + Math.sin(ang * 1.3) * h * 0.22;
          const rad = (h * 0.18 + bin * h * 0.28 * sens);
          const grad = ctx2d.createRadialGradient(cx, cy, 0, cx, cy, rad);
          grad.addColorStop(0, colors[i % colors.length] + "cc");
          grad.addColorStop(1, "transparent");
          ctx2d.fillStyle = grad;
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, rad, 0, Math.PI * 2);
          ctx2d.fill();
        }
      } else if (style === "kawarp") {
        const cols = 20, rows = 12;
        ctx2d.strokeStyle = colors[0];
        ctx2d.lineWidth = 1;
        for (let y = 0; y <= rows; y++) {
          ctx2d.beginPath();
          for (let x = 0; x <= cols; x++) {
            const bin = active ? freq[Math.floor(((x + y) % freq.length))] / 255 : 0.1;
            const warp = Math.sin(phaseRef.current + x * 0.4 + y * 0.4) * (8 + bin * 30 * sens);
            const px = (x / cols) * w;
            const py = (y / rows) * h + warp;
            if (x === 0) ctx2d.moveTo(px, py); else ctx2d.lineTo(px, py);
          }
          ctx2d.globalAlpha = bright * 0.5;
          ctx2d.stroke();
        }
        ctx2d.globalAlpha = bright;
      }
    };
    draw();
    return () => { cancelAnimationFrame(rafRef.current); ro.disconnect(); };
  }, [style, mode, sensitivity, brightness, preset, getAnalyser, isPlaying, running]);

  return <canvas ref={canvasRef} className={`cosmicx-visualizer-canvas ${mode}`} style={{ height }} />;
}

export function NowPlayingVisualizer({ running = true }) {
  const { settings } = useUI();
  const [cyclePreset, setCyclePreset] = useState(settings.visualizerPreset || "auto");
  const presets = Object.keys(VISUALIZER_COLOR_SETS);

  useEffect(() => {
    if (!running) return undefined;
    if (!settings.cyclePresets) { setCyclePreset(settings.visualizerPreset || "auto"); return undefined; }
    const durMs = Math.max(3, Number(settings.cycleDuration) || 30) * 1000;
    const id = setInterval(() => {
      setCyclePreset((prev) => {
        if (settings.randomizePresets) {
          const opts = presets.filter((p) => p !== prev);
          return opts[Math.floor(Math.random() * opts.length)] || prev;
        }
        const idx = presets.indexOf(prev);
        return presets[(idx + 1) % presets.length];
      });
    }, durMs);
    return () => clearInterval(id);
  }, [running, settings.cyclePresets, settings.cycleDuration, settings.randomizePresets, settings.visualizerPreset]);

  if (!settings.visualizerEnabled) return null;
  return (
    <VisualizerCanvas
      mode={settings.visualizerMode || "solid"}
      style={settings.visualizerStyle || "butterchurn"}
      sensitivity={Number(settings.visualizerSensitivity) || 60}
      brightness={Number(settings.visualizerBrightness) || 100}
      preset={cyclePreset}
      running={running}
    />
  );
}

const NPX_COVER_FILL_STYLE = { width: "100%", height: "100%" };

function NpxPrevIcon() {
  return (
    <svg viewBox="0 0 67 38" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="5" strokeLinejoin="round">
      <path d="M33 2.5v33L2.5 19z" /><path d="M64.5 2.5v33L34 19z" />
    </svg>
  );
}
function NpxNextIcon() {
  return (
    <svg viewBox="0 0 67 38" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="5" strokeLinejoin="round">
      <path d="M34 2.5v33L64.5 19z" /><path d="M2.5 2.5v33L33 19z" />
    </svg>
  );
}
function NpxPlayIcon() {
  return (
    <svg viewBox="0 0 44 54" aria-hidden="true" fill="currentColor" stroke="currentColor" strokeWidth="8" strokeLinejoin="round">
      <path d="M4 4l36 23L4 50z" />
    </svg>
  );
}
function NpxPauseIcon() {
  return (
    <svg viewBox="0 0 44 54" aria-hidden="true" fill="currentColor">
      <rect x="3" y="3" width="14" height="48" rx="4" /><rect x="27" y="3" width="14" height="48" rx="4" />
    </svg>
  );
}
function NpxVolLowIcon() {
  return (
    <svg viewBox="0 0 17 17" aria-hidden="true" fill="currentColor">
      <path d="M0 5.5h3.8L9.5 1v15L3.8 11.5H0z" />
      <path d="M12.3 5.3a4.7 4.7 0 0 1 0 6.4" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}
function NpxVolHighIcon() {
  return (
    <svg viewBox="0 0 23 21" aria-hidden="true" fill="currentColor">
      <path d="M0 7h4.6L11.5 1.5v18L4.6 14H0z" />
      <path d="M14.8 6.6a5.6 5.6 0 0 1 0 7.8" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
      <path d="M18.2 3.6a9.6 9.6 0 0 1 0 13.8" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
    </svg>
  );
}
function NpxMoreIcon() {
  return (
    <svg viewBox="0 0 19 5" aria-hidden="true" fill="currentColor">
      <circle cx="2.5" cy="2.5" r="2.5" /><circle cx="9.5" cy="2.5" r="2.5" /><circle cx="16.5" cy="2.5" r="2.5" />
    </svg>
  );
}
function NpxHandleIcon() {
  return (
    <svg viewBox="0 0 18 8" aria-hidden="true" fill="currentColor">
      <rect x="0" y="0" width="18" height="2.4" rx="1.2" /><rect x="0" y="5.6" width="18" height="2.4" rx="1.2" />
    </svg>
  );
}

const LYR_CTRL_IDLE_MS = 5000;
const NPX_FALLBACK_LANGS = [
  { code: "en", label: "English" },
  { code: "id", label: "Indonesia" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh-CN", label: "中文 (简体)" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
];

function useNpxLyricsInfo(enabled, trackKey) {
  const [info, setInfo] = useState({ line: "", source: "", has: false, roman: false, trans: false, lang: "en" });
  const read = useCallback(() => {
    const el = typeof document !== "undefined" ? document.getElementById("cosmicx-am-lyrics-mobile") : null;
    if (!el) return null;
    let line = "";
    try {
      const node = el.shadowRoot?.querySelector(".lyrics-line.active:not(.lyrics-gap) .main-vocal-container");
      line = (node?.textContent || "").replace(/\s+/g, " ").trim();
    } catch {}
    let source = "";
    try {
      const raw = el.lyricsSource;
      if (raw) source = typeof el.constructor?.getDisplaySourceLabel === "function" ? el.constructor.getDisplaySourceLabel(raw) : String(raw);
    } catch {}
    return {
      line, source,
      has: Array.isArray(el.lyrics) ? el.lyrics.length > 0 : false,
      roman: !!el.showRomanization, trans: !!el.showTranslation, lang: el.translationLang || "en",
    };
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    const tick = () => {
      const next = read();
      if (!next) return;
      setInfo((prev) => (prev.line === next.line && prev.source === next.source && prev.has === next.has && prev.roman === next.roman && prev.trans === next.trans && prev.lang === next.lang ? prev : next));
    };
    tick();
    const id = setInterval(tick, 650);
    return () => clearInterval(id);
  }, [enabled, trackKey, read]);
  return { info, refresh: () => { const n = read(); if (n) setInfo(n); } };
}

const NPX_INL_LEAVE_MS = 460;
const NPX_INL_GAP_HOLD_MS = 900;

function toInlineLine(l) {
  if (!l || !Array.isArray(l.text)) return null;
  const words = l.text.map((sy) => ({ text: String(sy?.text ?? ""), s: Number(sy?.timestamp) || 0, e: Number(sy?.endtime) || 0 }));
  const text = words.map((w) => w.text).join("").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const t0 = Number(l.timestamp) || words[0]?.s || 0;
  const lastEnd = words.reduce((m, w) => Math.max(m, w.e), 0);
  const t1 = Math.max(Number(l.endtime) || 0, lastEnd);
  const sync = !!l.isWordSynced && words.length > 1 && words.some((w) => w.e > w.s);
  return { t0, t1, words, sync, text };
}

function useNpxLyricLines(enabled, trackKey) {
  const [lines, setLines] = useState([]);
  const prevTrackRef = useRef(trackKey);
  useEffect(() => {
    const trackChanged = prevTrackRef.current !== trackKey;
    prevTrackRef.current = trackKey;
    setLines([]);
    if (!enabled) return undefined;
    const getRaw = () => {
      const el = typeof document !== "undefined" ? document.getElementById("cosmicx-am-lyrics-mobile") : null;
      return el && Array.isArray(el.lyrics) ? el.lyrics : null;
    };
    const stale = trackChanged ? getRaw() : null;
    let last = null;
    const read = () => {
      const raw = getRaw();
      if (raw === last || (stale && raw === stale)) return;
      last = raw;
      setLines(raw && raw.length ? raw.map(toInlineLine).filter(Boolean).sort((a, b) => a.t0 - b.t0) : []);
    };
    read();
    const id = setInterval(read, 900);
    return () => clearInterval(id);
  }, [enabled, trackKey]);
  return lines;
}

function NpxInlineLine({ line, live, leaving, first, reg }) {
  const cls = `npx-inl-line ${line.sync ? "is-sync" : "is-plain"} ${live ? "is-live" : "is-wait"} ${leaving ? "is-leaving" : first ? "is-first" : "is-in"}`;
  return (
    <span className={cls} aria-hidden={leaving ? "true" : undefined}>
      {line.sync
        ? line.words.map((w, k) => <span key={k} className="w" ref={leaving ? undefined : (el) => reg(k, el)}>{w.text}</span>)
        : line.text}
      <ChevronRight className="chev" aria-hidden="true" />
    </span>
  );
}

function NpxInlineLyrics({ lines, disabled, active = true, onOpen, trackKey }) {
  const { isPlaying } = usePlayer();
  const playerTime = usePlayerTime();
  const anchorRef = useRef({ t: playerTime, at: typeof performance !== "undefined" ? performance.now() : 0 });
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const wordEls = useRef([]);
  const [view, setView] = useState({ i: -1, live: false, first: true });
  const [leaving, setLeaving] = useState(null);
  const viewRef = useRef(view);
  const idxHint = useRef(0);

  useEffect(() => { anchorRef.current = { t: playerTime, at: performance.now() }; }, [playerTime]);
  useEffect(() => { viewRef.current = { i: -1, live: false, first: true }; setView({ i: -1, live: false, first: true }); setLeaving(null); idxHint.current = 0; wordEls.current = []; }, [trackKey]);

  const reg = useCallback((k, el) => { wordEls.current[k] = el; }, []);

  useEffect(() => {
    if (disabled || !active || !lines.length) return undefined;
    let raf = 0;
    let leaveTimer = null;
    let resync = true;
    const lastP = [];
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const ls = linesRef.current;
      if (!ls.length) return;
      const a = anchorRef.current;
      const ms = a.t * 1000 + (playingRef.current ? Math.min(performance.now() - a.at, 600) : 0);
      let i = Math.min(idxHint.current, ls.length - 1);
      if (ls[i].t0 > ms) i = 0;
      while (i + 1 < ls.length && ls[i + 1].t0 <= ms) i += 1;
      idxHint.current = i;
      const started = ls[i].t0 <= ms;
      const end = ls[i].t1 > ls[i].t0 ? ls[i].t1 : (ls[i + 1]?.t0 ?? Infinity);
      const inGap = started && ms > end + NPX_INL_GAP_HOLD_MS && i + 1 < ls.length;
      const shown = !started ? 0 : inGap ? i + 1 : i;
      const live = started && !inGap;
      const cur = viewRef.current;
      if (resync) {
        resync = false;
        wordEls.current = [];
        lastP.length = 0;
        if (cur.i !== shown || cur.live !== live) {
          const next = { i: shown, live, first: true };
          viewRef.current = next;
          setLeaving(null);
          setView(next);
          return;
        }
      }
      if (cur.i !== shown || cur.live !== live) {
        if (cur.i !== shown && cur.i >= 0) {
          setLeaving({ i: cur.i, key: `${cur.i}-${Date.now()}` });
          clearTimeout(leaveTimer);
          leaveTimer = setTimeout(() => setLeaving(null), NPX_INL_LEAVE_MS);
          wordEls.current = [];
          lastP.length = 0;
        }
        const next = { i: shown, live, first: cur.i < 0 };
        viewRef.current = next;
        setView(next);
      }
      const line = ls[shown];
      if (line && line.sync) {
        const els = wordEls.current;
        for (let k = 0; k < line.words.length; k += 1) {
          const el = els[k];
          if (!el) continue;
          const w = line.words[k];
          const prog = w.e > w.s ? Math.min(1, Math.max(0, (ms - w.s) / (w.e - w.s))) : (ms >= w.s ? 1 : 0);
          const v = Math.round((prog * 106 - 6) * 10) / 10;
          if (lastP[k] !== v) { lastP[k] = v; el.style.setProperty("--p", `${v}%`); }
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); clearTimeout(leaveTimer); };
  }, [disabled, active, lines, trackKey]);

  const line = view.i >= 0 ? lines[view.i] : null;
  if (disabled || !lines.length || !line) return <div className="npx-inl is-empty" />;
  const gone = leaving && lines[leaving.i];
  return (
    <button type="button" className="npx-inl" onClick={onOpen} aria-label={line.text}>
      {gone && leaving.i !== view.i ? <NpxInlineLine key={`o${leaving.key}`} line={gone} live={false} leaving reg={reg} /> : null}
      <NpxInlineLine key={`i${view.i}`} line={line} live={view.live} first={view.first} reg={reg} />
    </button>
  );
}

const npxSz = (w, h) => ({ width: `calc(var(--u) * ${w})`, height: `calc(var(--u) * ${h})` });
function NpxLyricsIcon() {
  return (
    <svg viewBox="0 0 31 30" style={npxSz(31, 30)} aria-hidden="true" fill="currentColor">
      <path d="M7.5 1.5h16a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H15.5l-8 5v-5a6 6 0 0 1-6-6v-10a6 6 0 0 1 6-6z" fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
      <path d="M9.6 9h4.6v4.4c0 2-1.1 3.2-3 3.6l-.5-1.3c.9-.3 1.3-.8 1.3-1.6H9.6zm7.2 0h4.6v4.4c0 2-1.1 3.2-3 3.6l-.5-1.3c.9-.3 1.3-.8 1.3-1.6h-2.4z" />
    </svg>
  );
}
function NpxHeadphonesIcon() {
  return (
    <svg viewBox="0 0 25 25" style={npxSz(25, 25)} aria-hidden="true" fill="currentColor">
      <path d="M3.7 17v-4.6a8.8 8.8 0 0 1 17.6 0V17" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
      <rect x="0" y="13.6" width="7.6" height="11.4" rx="3.6" /><rect x="17.4" y="13.6" width="7.6" height="11.4" rx="3.6" />
    </svg>
  );
}
function NpxPersonIcon() {
  return (
    <svg viewBox="0 0 22 22" style={npxSz(22, 22)} aria-hidden="true" fill="currentColor">
      <circle cx="11" cy="4.8" r="4.8" /><path d="M0 22c0-5 4.4-7.6 11-7.6S22 17 22 22z" />
    </svg>
  );
}
function NpxListIcon() {
  return (
    <svg viewBox="0 0 31 23" style={npxSz(31, 23)} aria-hidden="true" fill="currentColor">
      <circle cx="2.4" cy="2.4" r="2.4" /><circle cx="2.4" cy="11.5" r="2.4" /><circle cx="2.4" cy="20.6" r="2.4" />
      <rect x="9" y="0.9" width="22" height="3" rx="1.5" /><rect x="9" y="10" width="22" height="3" rx="1.5" /><rect x="9" y="19.1" width="22" height="3" rx="1.5" />
    </svg>
  );
}
function NpxShuffleIcon() {
  return (
    <svg viewBox="0 0 29 24" style={npxSz(29, 24)} aria-hidden="true" fill="currentColor">
      <g fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1.8 5h4.4c7 0 8.3 14 15.6 14h1" /><path d="M1.8 19h4.4c2.6 0 4.4-1.2 6-3.2" /><path d="M15.4 8.2C17.2 6 19 5 21.8 5h1" />
      </g>
      <path d="M22.5 0L29 5l-6.5 5zM22.5 14L29 19l-6.5 5z" />
    </svg>
  );
}
function NpxRepeatIcon({ one = false }) {
  return (
    <svg viewBox="0 0 25 21" style={npxSz(25, 21)} aria-hidden="true" fill="currentColor">
      <g fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5.5 4h12.5a4 4 0 0 1 4 4v1.5" /><path d="M19.5 17H7a4 4 0 0 1-4-4v-1.5" />
      </g>
      <path d="M16.5 0L23 4l-6.5 4zM8.5 13L2 17l6.5 4z" />
      {one ? <path d="M11 7.4l2.2-1.2v8.6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : null}
    </svg>
  );
}
function NpxInfinityIcon() {
  return (
    <svg viewBox="0 0 29 15" style={npxSz(29, 15)} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 7.5c-2-3-4-5.5-7-5.5a5.5 5.5 0 0 0 0 11c3 0 5-2.5 7-5.5s4-5.5 7-5.5a5.5 5.5 0 0 1 0 11c-3 0-5-2.5-7-5.5z" />
    </svg>
  );
}
function NpxHeartIcon({ filled }) {
  return (
    <svg viewBox="-1 -1 26 24" aria-hidden="true" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
      <path d="M12 20.4C5.4 15.5 1.6 12 1.6 7.5a5.4 5.4 0 0 1 10.4-2 5.4 5.4 0 0 1 10.4 2c0 4.5-3.8 8-10.4 12.9z" />
    </svg>
  );
}
function NpxNoteIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 21 21" aria-hidden="true" fill="currentColor">
      <path d="M7.4 3.2L17.6 1.6v4L7.4 7.2z" /><rect x="6.4" y="3" width="1.8" height="11.2" /><rect x="16.2" y="1.6" width="1.8" height="10.6" />
      <ellipse cx="4.9" cy="15.4" rx="3" ry="2.4" transform="rotate(-18 4.9 15.4)" /><ellipse cx="14.7" cy="13.8" rx="3" ry="2.4" transform="rotate(-18 14.7 13.8)" />
    </svg>
  );
}
function NpxSnippetRow({ mode, info, hintKey, lyricsDisabled, onOpenLyrics, onOpenProviders }) {
  const { t } = useUI();
  const hint = useMemo(() => (Math.random() < 0.5 ? t("npHintIntro") : t("npHintChorus")), [hintKey, t]);
  if (mode === "lyrics") {
    if (!info.source) return <div className="npx-snip is-credit" />;
    return (
      <div className="npx-snip is-credit">
        <button type="button" className="npx-credit" onClick={onOpenProviders} aria-haspopup="dialog">{t("npLyricsBy")} {info.source}</button>
      </div>
    );
  }
  if (lyricsDisabled) return <div className="npx-snip" />;
  return (
    <button type="button" className="npx-snip" onClick={onOpenLyrics} aria-label={t("npLyricSnippetOpen")}>
      <NpxNoteIcon className="note" />
      <span className="txt">{info.line || hint}</span>
      <ChevronRight className="chev" aria-hidden="true" />
    </button>
  );
}

function NpxBottomRow({ mode, onToggleLyrics, lyricsDisabled, onToggleQueue, onClose }) {
  const { t, settings, updateSettings, pushToast } = useUI();
  const { shuffle, toggleShuffle, repeat, cycleRepeat, room } = usePlayer();
  const { navigate } = useRouter();
  const autoplayOn = settings.autoplay !== false;
  const queue = mode === "queue";
  return (
    <div className="npx-bottom">
      <button type="button" className={`npx-circ is-lyrics ${mode === "lyrics" ? "on" : ""}`} onClick={onToggleLyrics} disabled={lyricsDisabled} aria-label={t("lyrics")} aria-pressed={mode === "lyrics"}>
        <NpxLyricsIcon />
      </button>
      <div className={`npx-pill ${queue ? "is-3" : "is-2"}`} role="group">
        {queue ? (
          <>
            <button type="button" className={`seg ${shuffle ? "on" : ""}`} onClick={toggleShuffle} disabled={!!room} aria-label={t("shuffle")} aria-pressed={shuffle}><NpxShuffleIcon /></button>
            <button type="button" className={`seg ${repeat !== "off" ? "on" : ""}`} onClick={cycleRepeat} disabled={!!room} aria-label={t("repeat")} aria-pressed={repeat !== "off"}><NpxRepeatIcon one={repeat === "one"} /></button>
            <button type="button" className={`seg ${autoplayOn ? "on" : ""}`} onClick={() => updateSettings({ autoplay: !autoplayOn })} aria-label={t("npAutoplayToggle")} aria-pressed={autoplayOn}><NpxInfinityIcon /></button>
          </>
        ) : (
          <>
            <button type="button" className="seg" onClick={() => pushToast(t("airplayUnavailable", "Output perangkat tidak tersedia di browser"))} aria-label={t("npOutput")}><NpxHeadphonesIcon /></button>
            <button type="button" className="seg" onClick={() => { onClose?.(); navigate("roomLobby"); }} aria-label={t("npListeningRoom")}><NpxPersonIcon /></button>
          </>
        )}
      </div>
      <button type="button" className={`npx-circ is-queue ${queue ? "on" : ""}`} onClick={onToggleQueue} aria-label={t("openQueue")} aria-pressed={queue}>
        <NpxListIcon />
      </button>
    </div>
  );
}

function NpxTransport() {
  const { isPlaying, togglePlay, next, prev, currentTrack, room, posInOrder } = usePlayer();
  const { authUser, t } = useUI();
  const isHost = !room || !authUser || room.hostId === authUser.id;
  const locked = !!(room && room.hostOnlyControl && !isHost);
  const off = !currentTrack || locked;
  return (
    <div className="npx-transport">
      <button type="button" className={`skip prev ${posInOrder <= 0 && !room ? "is-dim" : ""}`} onClick={() => prev()} disabled={off} aria-label={t("previous")}><NpxPrevIcon /></button>
      <button type="button" className="play" onClick={togglePlay} disabled={off} aria-label={isPlaying ? t("pause") : t("play")}>{isPlaying ? <NpxPauseIcon /> : <NpxPlayIcon />}</button>
      <button type="button" className="skip next" onClick={() => next(false)} disabled={off} aria-label={t("next")}><NpxNextIcon /></button>
    </div>
  );
}

function NpxQueueRow({ track, handle, current, onPlay, onRemove, dragProps, style, className = "" }) {
  const { t } = useUI();
  return (
    <div className={`npx-q-row ${current ? "is-current" : ""} ${className}`} style={style}>
      {handle && (
        <button type="button" className="handle" aria-label={t("npReorder")} {...(dragProps || {})} tabIndex={dragProps ? 0 : -1}><NpxHandleIcon /></button>
      )}
      <button type="button" className="main" onClick={onPlay} disabled={!onPlay}>
        <span className="thumb"><SmartCover src={track.cover} seed={String(track.id) + track.title} size={126} radius={6} style={{ width: "100%", height: "100%" }} /></span>
        <span className="txt">
          <span className="t">{track.explicit ? <span className="npx-q-e" title="Explicit">E</span> : null}<span className="tt">{track.title}</span></span>
          <span className="a">{track.artist?.name || "\u2014"}</span>
        </span>
      </button>
      {current && <AudioLines className="eq" aria-hidden="true" />}
      <button type="button" className="rm" onClick={onRemove} aria-label={t("npRemoveFromQueue")}><X aria-hidden="true" /></button>
    </div>
  );
}

function NpxQueueView({ active, currentTrack, onCollapse }) {
  const { t } = useUI();
  const {
    upNext, suggestedQueue, removeFromQueue, moveQueueItem, selectQueuePosition, posInOrder,
    dismissSuggestion, playSuggestion, next, isPlaying, room,
  } = usePlayer();
  const scRef = useRef(null);
  const [drag, setDrag] = useState(null);

  useEffect(() => { if (!active && scRef.current) scRef.current.scrollTop = 0; }, [active]);

  const onScroll = (e) => onCollapse(e.currentTarget.scrollTop > 2);

  const startDrag = (e, index) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const row = e.currentTarget.closest(".npx-q-row");
    setDrag({ from: index, over: index, startY: e.clientY, dy: 0, h: row?.getBoundingClientRect().height || 60 });
  };
  const moveDrag = (e) => {
    setDrag((d) => {
      if (!d) return d;
      const dy = e.clientY - d.startY;
      const over = clamp(d.from + Math.round(dy / d.h), 0, upNext.length - 1);
      return { ...d, dy, over };
    });
  };
  const endDrag = (commit) => {
    if (commit && drag && drag.from !== drag.over) moveQueueItem(drag.from, drag.over);
    setDrag(null);
  };

  const rowStyle = (i) => {
    if (!drag) return undefined;
    if (drag.from === i) return { transform: `translateY(${drag.dy}px)`, zIndex: 2, background: "rgba(255,255,255,.08)" };
    if (drag.from < drag.over && i > drag.from && i <= drag.over) return { transform: "translateY(-100%)" };
    if (drag.from > drag.over && i >= drag.over && i < drag.from) return { transform: "translateY(100%)" };
    return undefined;
  };

  return (
    <div className={`npx-queue ${active ? "is-active" : ""}`} aria-hidden={!active}>
      <div className="npx-q-scroll cosmicx-scroll" ref={scRef} onScroll={onScroll}>
        <div className="npx-q-label first">{t("npQueueNow")}</div>
        {currentTrack && (
          <NpxQueueRow track={currentTrack} current onRemove={() => next(false)} />
        )}
        {upNext.length > 0 && (
          <>
            <div className="npx-q-label">{t("npUpNext")}</div>
            {upNext.map((tr, i) => (
              <NpxQueueRow
                key={`${tr.id}-${i}`} track={tr} handle
                style={rowStyle(i)}
                dragProps={{
                  onPointerDown: (e) => startDrag(e, i), onPointerMove: moveDrag,
                  onPointerUp: () => endDrag(true), onPointerCancel: () => endDrag(false),
                }}
                onPlay={() => selectQueuePosition(posInOrder + 1 + i)}
                onRemove={() => removeFromQueue(i)}
              />
            ))}
          </>
        )}
        {!room && suggestedQueue.length > 0 && (
          <>
            <div className="npx-q-auto">
              <InfinityIcon aria-hidden="true" />
              <div className="txt"><div className="t">{t("npAutoplayTitle")}</div><div className="d">{t("npAutoplayDesc")}</div></div>
            </div>
            {suggestedQueue.map((tr) => (
              <NpxQueueRow key={tr.id} track={tr} handle onPlay={() => playSuggestion(tr)} onRemove={() => dismissSuggestion(tr)} />
            ))}
          </>
        )}
        <div className="npx-q-end" />
      </div>
    </div>
  );
}

export function NowPlayingSheet({ open, onClose, onOpenQueue }) {
  const {
    currentTrack, seekTo, isPreviewClip, audioFormat, retryPlayback,
    liked, toggleLike, loadingAudio, currentTrackHasLyrics, isPlaying, togglePlay, next, prev, playSource,
  } = usePlayer();
  const { navigate } = useRouter();
  const { t, settings, updateSettings, lyricsOpen, toggleLyrics, pushToast, authUser } = useUI();
  const { registerFill, registerThumb, getRatio, onSeekRatio, duration } = useScrubberBindingStatic();
  const playFailed = !!useActivePlaybackError();
  const clientDynamicColor = useDominantColor(settings.dynamicColors ? currentTrack?.cover : null);
  const [serverDominantColor, setServerDominantColor] = useState(null);
  useEffect(() => { setServerDominantColor(null); }, [currentTrack?.id]);

  const dynamicColor = settings.dynamicColors ? (serverDominantColor || clientDynamicColor) : null;
  const reduceMotion = !!settings.reducedMotion || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const meshEnabled = settings.coverBackground !== false;
  const meshPalette = useCoverPalette(meshEnabled ? currentTrack?.cover : null, serverDominantColor || clientDynamicColor);
  const isBleed = !settings.cdCoverSpin && !settings.tiltCover;
  const [queueMode, setQueueMode] = useState(false);
  const [qCollapsed, setQCollapsed] = useState(false);
  const [lyrCtrlOpen, setLyrCtrlOpen] = useState(true);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const playingFrom = playSource?.label ? `${t("npPlayingFrom")} ${playSource.label}` : (playSource?.type === "search" ? `${t("npPlayingFrom")} ${t("search", "Search")}` : t("nowPlaying"));
  const tilt = useTilt({ enabled: !!settings.tiltCover, distance: Number(settings.tiltDistance) || 10, speed: Number(settings.tiltSpeed) || 240 });
  const isLiked = currentTrack && liked.has(String(currentTrack.videoId || currentTrack.id));
  const lyricsDisabled = !currentTrack || !currentTrackHasLyrics;
  const formatLabel = audioFormat && audioFormat !== "unavailable" ? audioFormat.label : null;
  const { format: techFormat } = useReconciledFormat(currentTrack);
  const formatBadge = formatLabel ? formatBadgeText(formatLabel, techFormat) : null;
  const tx = (idText, enText) => (settings.language === "en" ? enText : idText);
  const qualityInfo = qualityDialogInfo(techFormat, formatLabel, settings.language === "en" ? "en" : "id");
  const openAudioSettings = () => {
    setQualityOpen(false);
    try { window.sessionStorage.setItem("cosmicx.settingsTab", "audio"); } catch {}
    onClose();
    navigate("settings");
  };
  const [moreOpen, setMoreOpen] = useState(false);
  const [qualityOpen, setQualityOpen] = useState(false);
  const [providersOpen, setProvidersOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [aodOpen, setAodOpen] = useState(false);
  const [uiHidden, setUiHidden] = useState(false);
  const [artworkReloadToken, setArtworkReloadToken] = useState(0);
  const handleMore = () => { if (!currentTrack) return; setMoreOpen(true); };
  const handleReloadArtwork = () => {
    if (!settings.animatedArtwork) {
      pushToast(t("npArtworkReloadNeedsSetting"));
      return;
    }
    setArtworkReloadToken((n) => n + 1);
  };
  const handleArtworkReloadResult = (status) => {
    if (status === "success") pushToast(t("npArtworkReloaded"));
    else if (status === "rate_limited") pushToast(t("npArtworkReloadRateLimited"));
    else if (status === "not_found") pushToast(t("npArtworkReloadFailed"));
    else pushToast(t("npArtworkReloadError"));
  };
  const reloadResultRef = useRef(handleArtworkReloadResult);
  reloadResultRef.current = handleArtworkReloadResult;
  const onReloadResultStable = useCallback((status) => reloadResultRef.current(status), []);
  const handleFullscreenCoverClick = () => {
    const action = settings.fullscreenCoverClick || "exit";
    if (action === "exit") onClose();
    else if (action === "hide") setUiHidden((h) => !h);
    else if (action === "pause") togglePlay();
    else if (action === "next") next(false);
    else if (action === "prev") prev();
  };
  useEffect(() => { if (!open) setUiHidden(false); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const end = beginHeavyTransition(220);
    return end;
  }, [open]);
  useEffect(() => { setUiHidden(false); }, [currentTrack?.id]);

  const lyricsMode = !!(open && lyricsOpen && !queueMode);
  const mode = queueMode ? "queue" : lyricsMode ? "lyrics" : "player";
  const compact = lyricsMode || queueMode;
  const [lyricsMounted, setLyricsMounted] = useState(false);
  const [lyricsUnsynced, setLyricsUnsynced] = useState(false);
  const [suppressLyricsBlur, setSuppressLyricsBlur] = useState(isHeavyTransition());
  useEffect(() => subscribeHeavyTransition(setSuppressLyricsBlur), []);

  const coverRef = useRef(null);
  const metaRef = useRef(null);
  const actionsRef = useRef(null);
  const controlsRef = useRef(null);
  const sheetRef = useRef(null);
  const backdropRef = useRef(null);
  useEffect(() => registerNowPlayingSheet(sheetRef.current, backdropRef.current), []);
  const flipTargets = useRef([
    { ref: coverRef },
    { ref: metaRef, uniform: true },
    { ref: actionsRef, uniform: true },
  ]).current;
  const captureHeroFlip = useHeroFlip(compact, flipTargets);

  const bodyScrollRef = useRef(null);
  const lyricsWrapRef = useRef(null);

  useEffect(() => {
    if (!lyricsMode || !lyrCtrlOpen || langMenuOpen) return undefined;
    const ctrl = controlsRef.current;
    const wrap = lyricsWrapRef.current;
    let timer = null;
    let holding = false;
    const arm = () => {
      clearTimeout(timer);
      timer = holding ? null : setTimeout(() => setLyrCtrlOpen(false), LYR_CTRL_IDLE_MS);
    };
    const hold = () => { holding = true; clearTimeout(timer); };
    const release = () => { holding = false; arm(); };
    const targets = [ctrl, wrap].filter(Boolean);
    const opts = { passive: true, capture: true };
    targets.forEach((el) => {
      el.addEventListener("pointerdown", hold, opts);
      el.addEventListener("touchstart", hold, opts);
      ["pointermove", "touchmove", "wheel", "click", "keydown"].forEach((ev) => el.addEventListener(ev, arm, opts));
    });
    ["pointerup", "pointercancel", "touchend", "touchcancel"].forEach((ev) => window.addEventListener(ev, release, true));
    arm();
    return () => {
      clearTimeout(timer);
      targets.forEach((el) => {
        el.removeEventListener("pointerdown", hold, opts);
        el.removeEventListener("touchstart", hold, opts);
        ["pointermove", "touchmove", "wheel", "click", "keydown"].forEach((ev) => el.removeEventListener(ev, arm, opts));
      });
      ["pointerup", "pointercancel", "touchend", "touchcancel"].forEach((ev) => window.removeEventListener(ev, release, true));
    };
  }, [lyricsMode, lyrCtrlOpen, langMenuOpen, currentTrack?.id]);

  useEffect(() => {
    if (!lyricsMode) return undefined;
    const wrap = lyricsWrapRef.current;
    if (!wrap) return undefined;
    let lastY = null;
    const onStart = (e) => { lastY = e.touches?.[0]?.clientY ?? null; };
    const onMove = (e) => {
      const y = e.touches?.[0]?.clientY;
      if (lastY == null || y == null) return;
      const dy = y - lastY;
      if (dy < -14) { setLyrCtrlOpen(true); lastY = y; }
      else if (dy > 14) lastY = y;
    };
    const onWheel = (e) => { if (e.deltaY > 6) setLyrCtrlOpen(true); };
    const opts = { passive: true };
    wrap.addEventListener("touchstart", onStart, opts);
    wrap.addEventListener("touchmove", onMove, opts);
    wrap.addEventListener("wheel", onWheel, opts);
    return () => {
      wrap.removeEventListener("touchstart", onStart, opts);
      wrap.removeEventListener("touchmove", onMove, opts);
      wrap.removeEventListener("wheel", onWheel, opts);
    };
  }, [lyricsMode, currentTrack?.id]);
  const handleGrabberTap = () => onClose();
  const swipeDown = useVerticalSwipe({ active: open, direction: "down", onTrigger: handleGrabberTap, dragRef: sheetRef, scrollRef: bodyScrollRef });

  const trackKey = currentTrack?.id;
  useEffect(() => { setLyricsUnsynced(false); }, [trackKey]);
  useEffect(() => { if (!open) { setQueueMode(false); setQCollapsed(false); } }, [open]);
  useEffect(() => { if (!queueMode) setQCollapsed(false); }, [queueMode]);
  useLayoutEffect(() => { if (open) setLyrCtrlOpen(true); }, [lyricsMode, open]);
  useLayoutEffect(() => {
    if (!open) { setOpening(false); return undefined; }
    setOpening(true);
    const id = setTimeout(() => setOpening(false), 180);
    return () => clearTimeout(id);
  }, [open]);
  const lyricsPoll = useNpxLyricsInfo(open && lyricsMounted && (lyricsMode || queueMode), trackKey);
  const lyricsInfo = lyricsPoll.info;
  const inlineLines = useNpxLyricLines(open && lyricsMounted && !lyricsMode, trackKey);
  const [hintTick, setHintTick] = useState(0);
  useEffect(() => { setHintTick((n) => n + 1); }, [open, trackKey, mode]);
  useEffect(() => { if (lyricsMode) setLyricsMounted(true); else setLyricsUnsynced(false); }, [lyricsMode]);
  useEffect(() => {
    if (!lyricsMode) return;
    // ensure lyrics pane gets focus on active line ASAP after opening
    const t = setTimeout(() => {
      const el = document.getElementById("cosmicx-am-lyrics-mobile");
      if (el && typeof el.resumeAutoScroll === "function") {
        try { el.resumeAutoScroll(); } catch {}
      }
    }, 80);
    return () => clearTimeout(t);
  }, [lyricsMode, trackKey]);
  useEffect(() => {
    if (!open || lyricsMounted || lyricsDisabled) return undefined;
    let idleId = null;
    const idle = typeof window !== "undefined" && window.requestIdleCallback;
    const timer = setTimeout(() => {
      if (idle) idleId = window.requestIdleCallback(() => setLyricsMounted(true), { timeout: 3000 });
      else setLyricsMounted(true);
    }, 900);
    return () => {
      clearTimeout(timer);
      if (idleId != null && window.cancelIdleCallback) window.cancelIdleCallback(idleId);
    };
  }, [open, lyricsMounted, lyricsDisabled]);

  const handleLyricsToggle = () => {
    captureHeroFlip();
    if (queueMode) { setQueueMode(false); if (!lyricsOpen) toggleLyrics(); return; }
    toggleLyrics();
  };
  const handleQueueToggle = () => {
    captureHeroFlip();
    if (queueMode) { setQueueMode(false); return; }
    setQueueMode(true);
    if (lyricsOpen) toggleLyrics();
  };
  const toggleLyricsLayer = (kind) => {
    const el = document.getElementById("cosmicx-am-lyrics-mobile");
    if (!el) return;
    try {
      const fn = kind === "roman" ? el.toggleRomanization : el.toggleTranslation;
      const res = typeof fn === "function" ? fn.call(el) : null;
      if (res && typeof res.then === "function") res.then(lyricsPoll.refresh, lyricsPoll.refresh); else lyricsPoll.refresh();
    } catch {}
  };
  const lyricsLangs = useMemo(() => {
    const ctor = typeof customElements !== "undefined" ? customElements.get("am-lyrics") : null;
    return ctor && Array.isArray(ctor.TRANSLATION_LANGUAGES) ? ctor.TRANSLATION_LANGUAGES : NPX_FALLBACK_LANGS;
  }, []);
  const currentLangLabel = (lyricsLangs.find((l) => l.code === lyricsInfo.lang) || lyricsLangs[0] || { label: "" }).label;
  const pickLyricsLang = (code) => {
    const el = document.getElementById("cosmicx-am-lyrics-mobile");
    setLangMenuOpen(false);
    if (!el || typeof el.changeTranslationLang !== "function") return;
    try {
      const res = el.changeTranslationLang(code);
      if (res && typeof res.then === "function") res.then(lyricsPoll.refresh, lyricsPoll.refresh); else lyricsPoll.refresh();
    } catch { lyricsPoll.refresh(); }
  };
  useEffect(() => {
    if (langMenuOpen && !(lyricsMode && lyricsInfo.trans)) setLangMenuOpen(false);
  }, [langMenuOpen, lyricsMode, lyricsInfo.trans]);
  const deviceName = (() => {
    const raw = String(authUser?.name || authUser?.username || authUser?.displayName || "").trim();
    return raw ? `${raw.split(/\s+/)[0]}${t("npPhoneSuffix")}` : t("npThisPhone");
  })();

  const scrollToActiveLyric = () => {
    const el = document.getElementById("cosmicx-am-lyrics-mobile");
    if (!el) return;
    if (typeof el.resumeAutoScroll === "function") {
      el.resumeAutoScroll();
    }
    setLyricsUnsynced(false);
  };

  useEffect(() => {
    if (!lyricsMounted || !lyricsMode) return undefined;
    let observer;
    let retryTimer;
    let tries = 0;

    const attach = () => {
      const el = document.getElementById("cosmicx-am-lyrics-mobile");
      const container = el?.lyricsContainer;
      if (!container) {
        if (tries++ < 12) retryTimer = setTimeout(attach, 180);
        return;
      }
      const sync = () => setLyricsUnsynced(container.classList.contains("user-scrolling"));
      sync();
      observer = new MutationObserver(sync);
      observer.observe(container, { attributes: true, attributeFilter: ["class"] });
    };
    attach();

    return () => {
      clearTimeout(retryTimer);
      observer?.disconnect();
      setLyricsUnsynced(false);
    };
  }, [lyricsMounted, lyricsMode, trackKey]);

  const coverArt = useMemo(() => (
    <AnimatedCover
      src={currentTrack?.cover} seed={(currentTrack?.id || "") + (currentTrack?.title || "")} size={320} radius={10}
      style={NPX_COVER_FILL_STYLE}
      song={currentTrack?.title} artist={currentTrack?.artist?.name}
      animated={!!settings.animatedArtwork} reduceMotion={reduceMotion}
      onColor={setServerDominantColor}
      reloadToken={artworkReloadToken}
      onReloadResult={onReloadResultStable}
      active={open && isPlaying}
      still={compact}
    />
  ), [currentTrack?.cover, currentTrack?.id, currentTrack?.title, currentTrack?.artist?.name, settings.animatedArtwork, reduceMotion, artworkReloadToken, onReloadResultStable, open, isPlaying, compact]);

  const showSheetVisualizer = !!settings.visualizerEnabled && settings.visualizerMode === "solid";
  const showCoverVisualizer = !!settings.visualizerEnabled && settings.visualizerMode === "blended";
  const sheetVisualizer = useMemo(() => (
    showSheetVisualizer ? <div className="cosmicx-sheet-visualizer" aria-hidden="true"><NowPlayingVisualizer running={open} /></div> : null
  ), [showSheetVisualizer, open]);
  const coverVisualizer = useMemo(() => (
    showCoverVisualizer ? <div className="npx-cover-visualizer" aria-hidden="true"><NowPlayingVisualizer running={open} /></div> : null
  ), [showCoverVisualizer, open]);

  return (
    <>
      <div ref={backdropRef} className={`cosmicx-sheet-backdrop ${open ? "open" : ""}`} onClick={handleGrabberTap} />
      <div ref={sheetRef} className={`cosmicx-sheet npx-v2 ${open ? "open" : ""} mode-${mode} ${lyricsMode ? "mode-lyrics" : ""} ${isPlaying ? "is-playing" : ""} ${uiHidden ? "is-ui-hidden" : ""} ${qCollapsed ? "is-qcollapsed" : ""} ${lyricsMode && lyrCtrlOpen ? "is-lyr-ctrl-open" : ""} ${opening ? "is-opening" : ""}`} aria-hidden={!open}>
        {currentTrack && meshEnabled && (
          <MeshGradient palette={meshPalette} active={open} still={reduceMotion} />
        )}
        {sheetVisualizer}
        <div
          className="cosmicx-sheet-grabber-row"
          onPointerDown={swipeDown.onPointerDown} onPointerMove={swipeDown.onPointerMove}
          onPointerUp={swipeDown.onPointerUp} onPointerCancel={swipeDown.onPointerCancel}
        >
          <button className="cosmicx-sheet-grabber" onClick={handleGrabberTap} aria-label={t("close")} />
          {playingFrom && <div className="npx-playfrom">{playingFrom}</div>}
        </div>
        {currentTrack && (
          <div ref={bodyScrollRef} className="cosmicx-sheet-body npx-body">
            <div
              className={`npx-hero ${compact ? "is-compact" : ""}`}
              onPointerDown={swipeDown.onPointerDown} onPointerMove={swipeDown.onPointerMove}
              onPointerUp={swipeDown.onPointerUp} onPointerCancel={swipeDown.onPointerCancel}
            >
              <div
                className={`npx-cover ${isBleed ? "is-bleed" : ""} ${settings.noRoundCover ? "no-round" : ""} ${settings.cdCoverSpin ? "cd-spin" : ""} ${settings.tiltCover ? "has-tilt" : ""}`}
                ref={(el) => { coverRef.current = el; tilt.ref.current = el; }}
                style={{ ...tilt.style, ...(dynamicColor ? (isBleed ? { "--npx-dynamic": dynamicColor } : { "--npx-dynamic": dynamicColor, boxShadow: `0 24px 60px rgba(0,0,0,.5), 0 0 60px -12px ${dynamicColor}` }) : {}) }}
                onPointerMove={settings.tiltCover ? tilt.onMove : undefined}
                onPointerLeave={settings.tiltCover ? tilt.onLeave : undefined}
                onClick={handleFullscreenCoverClick}
                role="button" tabIndex={0}
              >
                {coverVisualizer}
                {coverArt}
              </div>
              <div className="npx-metarow">
                <div className="npx-titles" ref={metaRef}>
                  <MarqueeText
                    as="div" className="t" text={currentTrack.title}
                    prefix={currentTrack.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
                    suffix={isPreviewClip ? <span className="badge">{t("preview30")}</span> : null}
                  />
                  <div
                    className="a"
                    onClick={() => { if (compact) return; currentTrack.artist?.id && navigate("artist", { params: { id: currentTrack.artist.id } }); onClose(); }}
                  >
                    {currentTrack.artist?.name}
                  </div>
                </div>
                <div className="npx-actions" ref={actionsRef}>
                  <button className={`cosmicx-icon-btn ${isLiked ? "active" : ""}`} onClick={() => toggleLike(currentTrack)} aria-label={t("like")} aria-pressed={!!isLiked}><NpxHeartIcon filled={!!isLiked} /></button>
                  <button className="cosmicx-icon-btn" onClick={handleMore} aria-label={t("menuMore")}><NpxMoreIcon /></button>
                  {currentTrack.source !== "local" && (
                    <button className="cosmicx-icon-btn npx-dl-btn" onClick={() => openDownload(currentTrack)} aria-label={t("menuDownload")} title={t("menuDownload")}><Download aria-hidden="true" /></button>
                  )}
                </div>
              </div>
            </div>

            {queueMode && <h2 className="npx-queue-title">{t("npQueueTitle")}</h2>}

            <div ref={lyricsWrapRef} className={`npx-lyrics-wrap ${lyricsMode ? "is-active" : ""}`}>
              {lyricsMounted && (
                <>
                  <NpxLyricsTimed
                    active={lyricsMode}
                    id="cosmicx-am-lyrics-mobile"
                    track={currentTrack}
                    onSeek={seekTo}
                    highlightColor="#f5f5f5"
                    fontSize={normLyricsFontSize(settings.lyricsFontSize)}
                    suppressBlur={suppressLyricsBlur || !lyricsMode}
                    hideChrome
                  />
                  {lyricsUnsynced && (
                    <button type="button" className="cosmicx-lyr2-pill" onClick={scrollToActiveLyric}>
                      {t("syncLyrics")}
                    </button>
                  )}
                </>
              )}
            </div>
            {lyricsMode && lyricsInfo.has && (
              <>
                <button type="button" className={`npx-lyr-btn is-left ${lyricsInfo.roman ? "on" : ""}`} onClick={() => toggleLyricsLayer("roman")} aria-label={t("npRomanize")} aria-pressed={lyricsInfo.roman}><Globe aria-hidden="true" /></button>
                <button type="button" className={`npx-lyr-btn is-right ${lyricsInfo.trans ? "on" : ""}`} onClick={() => toggleLyricsLayer("trans")} aria-label={t("npTranslate")} aria-pressed={lyricsInfo.trans}><Languages aria-hidden="true" /></button>
                {lyricsInfo.trans && (
                  <button type="button" className={`npx-lyr-btn npx-lyr-lang ${langMenuOpen ? "on" : ""}`} onClick={() => setLangMenuOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={langMenuOpen} aria-label={t("npTranslateLang")}>
                    <span>{currentLangLabel}</span>
                  </button>
                )}
                {langMenuOpen && lyricsInfo.trans && (
                  <>
                    <button type="button" className="npx-lang-scrim" onClick={() => setLangMenuOpen(false)} aria-label={t("close")} />
                    <div className="npx-lang-menu" role="listbox" aria-label={t("npTranslateLang")}>
                      {lyricsLangs.map((l) => (
                        <button key={l.code} type="button" role="option" aria-selected={l.code === lyricsInfo.lang} className={`npx-lang-item ${l.code === lyricsInfo.lang ? "on" : ""}`} onClick={() => pickLyricsLang(l.code)}>
                          {l.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}

            {lyricsMode && !lyrCtrlOpen && (
              <button type="button" className="npx-ctrl-zone" onClick={() => setLyrCtrlOpen(true)} aria-label={t("nowPlaying")} />
            )}

            <NpxQueueView active={queueMode} currentTrack={currentTrack} onCollapse={setQCollapsed} />

            <div className="npx-top-controls npx-controls" ref={controlsRef}>
              <SoftBoundary resetKey={trackKey} fallback={<div className="npx-inl is-empty" />}>
                <NpxInlineLyrics lines={inlineLines} disabled={lyricsDisabled || lyricsMode} active={open && !lyricsMode} onOpen={handleLyricsToggle} trackKey={trackKey} />
              </SoftBoundary>
              {mode !== "player" && (
                <NpxSnippetRow mode={mode} info={lyricsInfo} hintKey={hintTick} lyricsDisabled={lyricsDisabled} onOpenLyrics={handleLyricsToggle} onOpenProviders={() => setProvidersOpen(true)} />
              )}
              <PlaybackErrorNotice />
              <div className="cosmicx-scrubber-row">
                <NpxElapsed loading={loadingAudio || playFailed} />
                <Scrubber
                  getRatio={getRatio} onSeekRatio={onSeekRatio} registerFill={registerFill} registerThumb={registerThumb} loading={loadingAudio}
                  waveformSeed={settings.waveformSeekbar && currentTrack ? String(currentTrack.id || currentTrack.title || "") : null}
                />
                <NpxRemaining loading={loadingAudio || playFailed} duration={duration} />
                {!isPreviewClip && <QualityPill track={currentTrack} fallbackLabel={formatLabel} onClick={() => setQualityOpen(true)} />}
              </div>
              <NpxTransport />
              <VolumeControl showEndIcon coneAtZero />
              <NpxBottomRow mode={mode} onToggleLyrics={handleLyricsToggle} lyricsDisabled={lyricsDisabled} onToggleQueue={handleQueueToggle} onClose={onClose} />
              <div className="npx-device">{deviceName}</div>
            </div>
          </div>
        )}
      </div>

      <QualityDialog
        open={qualityOpen}
        info={qualityInfo}
        tx={tx}
        onClose={() => setQualityOpen(false)}
        onSettings={openAudioSettings}
      />
      <LyricsProviderMobileSheet open={providersOpen} tx={tx} onClose={() => setProvidersOpen(false)} />

      <TrackOptionsSheet
        open={moreOpen}
        track={currentTrack}
        formatLabel={formatBadge}
        isPreviewClip={isPreviewClip}
        onClose={() => setMoreOpen(false)}
        onOpenDetail={() => { setMoreOpen(false); setDetailOpen(true); }}
        onOpenAod={() => { setMoreOpen(false); setAodOpen(true); }}
        onNavigate={() => { setMoreOpen(false); onClose(); }}
        onReloadArtwork={() => { setMoreOpen(false); handleReloadArtwork(); }}
      />
      <TrackDetailSheet
        open={detailOpen}
        track={currentTrack}
        isPreviewClip={isPreviewClip}
        onClose={() => setDetailOpen(false)}
      />
      <AlwaysOnDisplay
        open={aodOpen}
        track={currentTrack}
        onClose={() => setAodOpen(false)}
        animated={!!settings.animatedArtwork}
        reduceMotion={reduceMotion}
        reloadToken={artworkReloadToken}
      />
    </>
  );
}

export function TrackOptionsSheet({ open, track, formatLabel, isPreviewClip = false, onClose, onOpenDetail, onOpenAod, onNavigate, onReloadArtwork }) {
  const { navigate } = useRouter();
  const { t, pushToast, openAddToPlaylist, settings } = useUI();
  const { promptCast, volume, muted } = usePlayer();
  const sheetRef = useRef(null);
  const [resolvingArtist, setResolvingArtist] = useState(false);
  const [resolvingAlbum, setResolvingAlbum] = useState(false);
  const [page, setPage] = useState("main");
  const isLocal = !track || track.source === "local";
  const up = useFlacUpgrade(!isLocal && !isPreviewClip ? track : null, settings.language === "en" ? "en" : "id");
  const closeAll = onNavigate || onClose;
  const volumePct = Math.round((muted ? 0 : volume) * 100);

  useEffect(() => { if (!open) setPage("main"); }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e) {
      if (e.key !== "Escape") return;
      if (page !== "main") setPage("main"); else onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, page]);

  if (!track) return null;

  const handleCast = async () => {
    onClose();
    const res = await promptCast();
    if (!res.ok) pushToast(res.reason === "unsupported" ? t("castUnsupported") : t("castNoDevice"));
  };
  const handleAddToPlaylist = () => { onClose(); openAddToPlaylist(track); };
  const handleShare = async () => {
    const url = buildShareUrl(track);
    if (navigator.share) {
      try {
        await navigator.share({ title: track.title, text: track.artist?.name || "", url });
        onClose();
        return;
      } catch {
        
      }
    }
    navigator.clipboard?.writeText(url);
    pushToast(t("linkCopied"));
    onClose();
  };

  const handleArtist = async () => {
    if (!track.artist?.name) return;
    if (track.artist?.id) { closeAll(); navigate("artist", { params: { id: track.artist.id } }); return; }
    setResolvingArtist(true);
    try {
      const { Api } = await import("./lib/api.js");
      const res = await Api.artist(track.artist.name);
      if (res?.name && isRelevantArtistMatch(res.name, track.artist.name)) {
        closeAll();
        navigate("artist", { params: { id: track.artist.id || track.artist.name } });
      } else {
        pushToast(t("artistNotFound"));
      }
    } catch {
      pushToast(t("artistNotFound"));
    } finally {
      setResolvingArtist(false);
    }
  };

  const handleAlbum = async () => {
    if (!track.album?.id) {
      if (!track.album?.title) return;
      setResolvingAlbum(true);
      try {
        const { Api } = await import("./lib/api.js");
        let albumId = null;
        try {
          const found = await Api.resolveAlbum({ title: track.album.title, artist: track.artist?.name });
          albumId = found?.id || null;
        } catch { /* cadangan: pencarian */ }
        if (!albumId) {
          const q = `${track.album.title} ${track.artist?.name || ""}`.trim();
          const results = await Api.search(q);
          const hit = (results || []).find((r) => r.album?.id && isRelevantArtistMatch(r.album.title || "", track.album.title));
          albumId = hit?.album?.id || null;
        }
        if (albumId) { closeAll(); navigate("album", { params: { id: albumId } }); }
        else pushToast(t("albumNotFound"));
      } catch {
        pushToast(t("albumNotFound"));
      } finally {
        setResolvingAlbum(false);
      }
      return;
    }
    closeAll();
    navigate("album", { params: { id: track.album.id } });
  };

  const gridItems = [
    !isLocal && { key: "cast", icon: <Cast size={20} />, label: t("npCast"), onSelect: handleCast },
    { key: "playlist", icon: <ListPlus size={20} />, label: t("npAddToPlaylist"), onSelect: handleAddToPlaylist },
    { key: "share", icon: <Share2 size={20} />, label: t("npShare"), onSelect: handleShare },
    !isLocal && { key: "download", icon: <Download size={20} />, label: t("menuDownload"), onSelect: () => { onClose(); openDownload(track); } },
    { key: "aod", icon: <Moon size={20} />, label: t("npAodMode"), onSelect: onOpenAod },
    !isLocal && onReloadArtwork
      && { key: "reloadArtwork", icon: <RefreshCw size={20} />, label: t("npReloadArtwork"), onSelect: onReloadArtwork },
  ].filter(Boolean);

  const navItems = [
    track.artist?.name && { key: "artist", icon: <Music2 size={18} />, label: t("npViewArtist"), onSelect: handleArtist, busy: resolvingArtist },
    (track.album?.id || track.album?.title) && { key: "album", icon: <Music2 size={18} />, label: t("npViewAlbum"), onSelect: handleAlbum, busy: resolvingAlbum },
  ].filter(Boolean);

  const fxTt = (id, en) => (settings.language === "en" ? en : id);
  const fx = fxSummary(settings, fxTt);
  const infoItems = [
    up.actionVisible && {
      key: "upgradeHires",
      icon: up.isRetry ? <RefreshCw size={18} /> : <Sparkles size={18} />,
      label: up.actionLabel,
      busy: up.isRunning,
      disabled: up.isRunning,
      onSelect: () => {
        onClose();
        up.trigger(pushToast);
      },
    },
    { key: "detail", icon: <Info size={18} />, label: t("npDetail"), onSelect: onOpenDetail },
    { key: "eq", icon: <SlidersHorizontal size={18} />, label: t("npEqualizer"), onSelect: () => setPage("eq"), meta: fx.eq },
    { key: "tempo", icon: <Gauge size={18} />, label: t("npTempoPitch"), onSelect: () => setPage("tempo"), meta: fx.tempo },
  ].filter(Boolean);

  return (
    <>
      <div className={`cosmicx-sheet-backdrop over-sheet ${open ? "open" : ""}`} onClick={onClose} />
      <div ref={sheetRef} className={`cosmicx-actionsheet cosmicx-optsheet ${open ? "open" : ""}`} aria-hidden={!open}>
        <div className="cosmicx-actionsheet-grabber" onClick={onClose} />

        {page === "eq" && <EqualizerPage onBack={() => setPage("main")} />}
        {page === "tempo" && <TempoPitchPage onBack={() => setPage("main")} />}
        {page === "main" && (<>
        <div className="cosmicx-optsheet-track">
          <SmartCover src={track.cover} seed={track.id + track.title} size={44} radius={8} style={{ width: 44, height: 44 }} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="cosmicx-optsheet-eyebrow">{t("nowPlaying")}</div>
            <MarqueeText
              as="div" className="t" text={track.title}
              prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
              suffix={formatLabel ? <span className="badge badge-opus">{formatLabel}</span> : null}
              snug
            />
            <div className="a">{track.artist?.name || "\u2014"}</div>
          </div>
        </div>

        <div className="cosmicx-optsheet-volume">
          <div className="row-label"><span>{t("volume")}</span><span>{volumePct}%</span></div>
          <VolumeControl showEndIcon />
        </div>

        <div className="cosmicx-optsheet-grid">
          {gridItems.map((item) => (
            <button key={item.key} type="button" className="cosmicx-optsheet-gridbtn" onClick={item.onSelect}>
              <span className="ic">{item.icon}</span>
              <span className="lbl">{item.label}</span>
            </button>
          ))}
        </div>

        {navItems.length > 0 && (
          <div className="cosmicx-optsheet-list">
            {navItems.map((item) => (
              <button
                key={item.key} type="button"
                className={`cosmicx-optsheet-listrow ${item.busy ? "is-busy" : ""}`}
                onClick={item.onSelect} disabled={item.busy}
              >
                {item.icon}<span>{item.label}</span>
                {item.busy && <span className="cosmicx-actionsheet-spinner" aria-hidden="true"><StarLoader size={20} color="currentColor" /></span>}
              </button>
            ))}
          </div>
        )}

        <div className="cosmicx-optsheet-list">
          {infoItems.map((item) => (
            <button
              key={item.key} type="button"
              className={`cosmicx-optsheet-listrow ${item.busy ? "is-busy" : ""}`}
              onClick={item.onSelect} disabled={item.disabled || item.busy}
            >
              {item.icon}<span>{item.label}</span>
              {item.busy && <span className="cosmicx-actionsheet-spinner" aria-hidden="true"><StarLoader size={20} color="currentColor" /></span>}
              {!item.busy && item.meta ? <span className="cosmicx-optsheet-badge is-on">{item.meta}</span> : null}
            </button>
          ))}
        </div>
        </>)}
      </div>
    </>
  );
}

function TrackDetailInfoTab({ track }) {
  const { t, pushToast } = useUI();
  const copy = (value) => { if (!value) return; navigator.clipboard?.writeText(String(value)); pushToast(t("copiedToClipboard")); };
  const rows = [
    { label: t("detailSongTitle"), value: track.title },
    { label: t("detailSongArtist"), value: track.artist?.name },
  ];
  if (track.album?.title) rows.push({ label: t("detailSongAlbum"), value: track.album.title });
  if (track.album?.releaseDate) rows.push({ label: t("detailReleaseDate"), value: String(track.album.releaseDate).slice(0, 10) });
  rows.push({ label: t("detailMediaId"), value: track.videoId || track.id });

  const { description, loading } = useTrackDescription(track);

  return (
    <>
      <div className="cosmicx-detailsheet-list">
        {rows.filter((r) => r.value).map((r, i) => (
          <div key={i} className="cosmicx-detailsheet-row">
            <div style={{ minWidth: 0 }}>
              <div className="lbl">{r.label}</div>
              <div className="val">{r.value}</div>
            </div>
            <button className="cosmicx-icon-btn sm" onClick={() => copy(r.value)} aria-label={t("copiedToClipboard")}><Copy size={15} /></button>
          </div>
        ))}
      </div>

      <div className="cosmicx-detailsheet-credits">
        <div className="cosmicx-detailsheet-subhead-row">
          <div className="cosmicx-detailsheet-subhead">{t("descriptionLabel")}</div>
          {description && (
            <button className="cosmicx-icon-btn sm" onClick={() => copy(description)} aria-label={t("copyLabel")}>
              <Copy size={15} />
            </button>
          )}
        </div>
        {description && <div className="cosmicx-detailsheet-description">{description}</div>}
        {!description && loading && <div className="cosmicx-detailsheet-description-loading">{t("loading")}</div>}
        {!description && !loading && <div className="cosmicx-detailsheet-description-empty">{t("descriptionUnavailable")}</div>}
      </div>
    </>
  );
}

const audioInfoStore = new Map();
const AUDIO_INFO_RETRY_MS = [1000, 1500, 2500, 4000, 6000, 9000, 12000];
const AUDIO_INFO_STORE_MAX = 300;

if (typeof window !== "undefined") {
  window.addEventListener("cosmicx:audio-info-updated", (ev) => {
    const { videoId, raw } = ev?.detail || {};
    if (!videoId || !raw || raw === "unavailable") return;
    for (const [k, e] of audioInfoStore.entries()) {
      if (!k.startsWith(`${videoId}|`)) continue;
      if (e.timer) { clearTimeout(e.timer); e.timer = null; }
      e.value = raw;
      e.done = true;
      e.running = false;
      e.listeners.forEach((fn) => fn(e.value));
    }
  });
}

function getAudioInfoEntry(videoId, fmt) {
  const key = `${videoId}|${fmt}`;
  let e = audioInfoStore.get(key);
  if (!e) {
    if (audioInfoStore.size >= AUDIO_INFO_STORE_MAX) {
      for (const [k, v] of audioInfoStore) {
        if (!v.listeners.size && !v.running) { audioInfoStore.delete(k); break; }
      }
    }
    e = { videoId, fmt, value: null, done: false, attempt: 0, running: false, timer: null, listeners: new Set() };
    audioInfoStore.set(key, e);
  }
  return e;
}

function pollAudioInfo(videoId, e) {
  if (e.done || e.running || e.timer) return;
  e.running = true;
  import("./lib/api.js")
    .then(({ Api }) => Api.trackAudioInfo(videoId, e.fmt))
    .catch(() => "unavailable")
    .then((v) => {
      e.running = false;
      const ok = !!v && v !== "unavailable";
      if (ok) e.value = v;
      const exhausted = e.attempt >= AUDIO_INFO_RETRY_MS.length;
      if (ok && isAudioInfoSettled(v)) e.done = true;
      else if (exhausted) {
        if (ok) e.done = true;
        else if (e.value == null) e.value = "unavailable";
      }
      e.listeners.forEach((fn) => fn(e.value));
      if (!e.done && !exhausted && e.listeners.size) {
        e.timer = setTimeout(() => {
          e.timer = null;
          e.attempt += 1;
          pollAudioInfo(videoId, e);
        }, AUDIO_INFO_RETRY_MS[e.attempt]);
      }
    });
}

export function useTrackAudioInfo(track, fmtArg = null) {
  const videoId = track?.videoId || track?.id || null;
  const fmt = fmtArg || getPreferredAudioFormat();
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!videoId) { setInfo("unavailable"); return undefined; }
    const e = getAudioInfoEntry(videoId, fmt);
    const listener = (v) => setInfo(v);
    setInfo(e.value ?? null);
    e.listeners.add(listener);
    if (!e.done) {
      if (e.attempt >= AUDIO_INFO_RETRY_MS.length && !e.running && !e.timer) e.attempt = 0;
      pollAudioInfo(videoId, e);
    }
    return () => {
      e.listeners.delete(listener);
      if (!e.listeners.size && e.timer) { clearTimeout(e.timer); e.timer = null; }
    };
  }, [videoId, fmt]);
  return info;
}

// Info kualitas yang JUJUR untuk sebuah lagu. Untuk lagu yang sedang diputar, yang dipakai adalah
// format yang benar-benar tersaji (audioFormat), bukan "rencana" dari preferensi. Jadi kalau user
// memilih lossless tapi jatuh ke fallback, yang tampil adalah kualitas fallback-nya (codec + kbps asli).
export function useReconciledFormat(track) {
  const { audioFormat, currentTrack } = usePlayer();
  const isCurrent = !!(track && currentTrack && currentTrack.id === track.id);
  const served = isCurrent && audioFormat && audioFormat !== "unavailable" ? audioFormat : null;
  const info = useTrackAudioInfo(track, served ? servedInfoFormat(served.codec) : null);
  const raw = unifyAudioInfoFields(info && info !== "unavailable" ? info : null);
  if (!isCurrent) return { format: raw, loading: info === null };
  if (!served) return { format: null, loading: audioFormat == null };
  return { format: reconcileFormat(raw, served), loading: info === null };
}

export function QualityPill({ track, fallbackLabel = null, className = "", onClick = null }) {
  const { audioFormat } = usePlayer();
  const { format } = useReconciledFormat(track);
  const label = fallbackLabel || (audioFormat && audioFormat !== "unavailable" ? audioFormat.label : null);
  const q = describeQuality(format, label);
  if (!q) return null;
  const kind = q.atmos ? "is-atmos has-ico" : q.hires ? "is-hires has-ico" : q.lossless ? "is-lossless has-ico" : "";
  const title = [q.main, q.detail].filter(Boolean).join(" \u00b7 ");
  const inner = (
    <>
      {q.lossless || q.atmos ? <LosslessMark className="q-ico" /> : null}
      <span className="m">{q.main}</span>
      {q.detail && !q.lossless ? <span className="d">{q.detail}</span> : null}
    </>
  );
  if (onClick) {
    return <button type="button" className={`cosmicx-quality ${kind} ${className}`} title={title} aria-label={title} aria-haspopup="dialog" onClick={onClick}>{inner}</button>;
  }
  return <span className={`cosmicx-quality ${kind} ${className}`} title={title}>{inner}</span>;
}

function TrackDetailTechnicalTab({ track, isPreviewClip }) {
  const { t, pushToast } = useUI();
  const copy = (value) => { if (!value) return; navigator.clipboard?.writeText(String(value)); pushToast(t("copiedToClipboard")); };

  const { format, loading: loadingInfo } = useReconciledFormat(track);
  const isFlac = !!format?.flac;

  const val = (v, suffix = "") => (loadingInfo ? t("loading") : v != null ? `${v}${suffix}` : t("detailNotAvailable"));

  const filesizeValue = loadingInfo ? t("loading")
    : format?.filesizeBytes ? `${(format.filesizeBytes / (1024 * 1024)).toFixed(1)} MB${format.filesizeIsEstimate ? " (\u2248)" : ""}`
    : t("detailNotAvailable");

  const durationValue = loadingInfo ? t("loading")
    : format?.durationSec ? formatTime(format.durationSec)
    : t("detailNotAvailable");

  const statusValue = () => {
    if (loadingInfo) return t("loading");
    const s = format?.status;
    if (format?.verified) return t("detailFlacVerified");
    if (s === "cached") return t("detailFlacVerified");
    if (s === "preparing" || s === "running") return t("detailFlacPreparing");
    if (s === "invalid") return t("detailFlacInvalid");
    if (s === "not-cached") return t("detailFlacNotCached");
    return t("detailNotAvailable");
  };

  const rows = [
    { label: t("detailQuality"), value: isPreviewClip ? t("detailQualityPreview") : t("detailQualityFull") },
    { label: t("detailCodec"), value: val(format?.codec ? format.codec.toUpperCase() : null) },
    ...(isFlac ? [{ label: t("detailLossless"), value: val(format?.lossless ? t("detailYes") : t("detailNo")) }] : []),
    { label: t("detailSampleRate"), value: val(format?.sampleRateHz ? `${(format.sampleRateHz / 1000).toFixed(1)} kHz (${format.sampleRateHz} Hz)` : null) },
    ...(isFlac ? [
      { label: t("detailBitDepth"), value: val(format?.bitsPerSample, " bit") },
      { label: t("detailChannels"), value: val(format?.channels ? chNameShort(format.channels) : null) },
      { label: t("detailDuration"), value: durationValue },
      ...((loadingInfo || format?.status || format?.verified) ? [{ label: t("detailStatus"), value: statusValue() }] : []),
    ] : []),
    { label: t("detailBitrate"), value: val(format?.bitrateKbps, " Kbps") },
    { label: t("detailFileSize"), value: filesizeValue },
    ...(isFlac && (loadingInfo || format?.sha256) ? [{ label: t("detailSha256"), value: val(format ? shortenSha256(format.sha256) : null) }] : []),
    ...(!isFlac ? [
      { label: t("detailMimeType"), value: val(format?.mimeType) },
      { label: t("detailItag"), value: val(format?.itag) },
    ] : []),
  ];

  return (
    <div className="cosmicx-detailsheet-list">
      {rows.map((r, i) => (
        <div key={i} className="cosmicx-detailsheet-row">
          <div style={{ minWidth: 0 }}>
            <div className="lbl">{r.label}</div>
            <div className="val">{r.value}</div>
          </div>
          <button className="cosmicx-icon-btn sm" onClick={() => copy(r.value)} aria-label={t("copiedToClipboard")}><Copy size={15} /></button>
        </div>
      ))}
    </div>
  );
}

function chNameShort(n) {
  if (n === 1) return "Mono";
  if (n === 2) return "Stereo";
  return `${n} kanal`;
}
function shortenSha256(v) {
  if (!v) return null;
  const s = String(v);
  return s.length <= 24 ? s : `${s.slice(0, 20)}\u2026`;
}

export function TrackDetailSheet({ open, track, isPreviewClip, onClose }) {
  const { t } = useUI();
  const [tab, setTab] = useState("info");
  const sheetRef = useRef(null);
  const swipeDown = useVerticalSwipe({ active: open, direction: "down", onTrigger: onClose, dragRef: sheetRef });
  useEffect(() => { if (open) setTab("info"); }, [open, track?.id]);

  if (!track) return null;

  return (
    <>
      <div className={`cosmicx-sheet-backdrop over-sheet ${open ? "open" : ""}`} onClick={onClose} />
      <div ref={sheetRef} className={`cosmicx-detailsheet ${open ? "open" : ""}`} aria-hidden={!open}>
        <div
          className="cosmicx-detailsheet-grabber" onClick={onClose}
          onPointerDown={swipeDown.onPointerDown} onPointerMove={swipeDown.onPointerMove}
          onPointerUp={swipeDown.onPointerUp} onPointerCancel={swipeDown.onPointerCancel}
        />
        <div className="cosmicx-detailsheet-body cosmicx-scroll">
          <div className="cosmicx-detailsheet-head">
            <SmartCover src={track.cover} seed={track.id + track.title} size={52} radius={10} style={{ width: 52, height: 52 }} />
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow">{t("npDetail")}</div>
              <MarqueeText
                as="div" className="ttl" text={track.title}
                prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
              />
              <div className="sub" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{track.artist?.name || "\u2014"}</div>
            </div>
          </div>

          <div className="cosmicx-detailsheet-tabs">
            <button className={tab === "info" ? "active" : ""} onClick={() => setTab("info")}>{t("detailTabInfo")}</button>
            <button className={tab === "technical" ? "active" : ""} onClick={() => setTab("technical")}>{t("detailTabTechnical")}</button>
          </div>

          {tab === "info"
            ? <TrackDetailInfoTab track={track} />
            : <TrackDetailTechnicalTab track={track} isPreviewClip={isPreviewClip} />}
        </div>
      </div>
    </>
  );
}

export function AlwaysOnDisplay({ open, track, onClose, animated = false, reduceMotion = false, reloadToken = 0 }) {
  const { t } = useUI();
  const { isPlaying } = usePlayer();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(() => setNow(new Date()), 1000 * 15);
    setNow(new Date());
    return () => clearInterval(id);
  }, [open]);

  if (!track) return null;
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");

  return (
    <div className={`cosmicx-aod ${open ? "open" : ""}`} aria-hidden={!open} onClick={onClose}>
      <div className="cosmicx-aod-clock">{hh}<span className="colon">:</span>{mm}</div>
      <div className="cosmicx-aod-track">
        <AnimatedCover
          src={track.cover} seed={track.id + track.title} size={28} radius={6} style={{ width: 28, height: 28 }}
          song={track.title} artist={track.artist?.name}
          animated={animated && open} reduceMotion={reduceMotion} reloadToken={reloadToken}
          active={isPlaying}
        />
        <div className="cosmicx-aod-meta">
          <MarqueeText
            as="div" className="t" text={track.title}
            prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
          />
          <div className="a">{track.artist?.name || "\u2014"}</div>
        </div>
        <span className={`cosmicx-aod-dot ${isPlaying ? "is-playing" : ""}`} aria-hidden="true" />
      </div>
      <div className="cosmicx-aod-hint">{t("aodTapToExit")}</div>
    </div>
  );
}

export function QueueSheet({ open, onClose }) {
  const { t } = useUI();
  const [tab, setTab] = useState("queue");
  const sheetRef = useRef(null);
  const swipeDown = useVerticalSwipe({ active: open, direction: "down", onTrigger: onClose, dragRef: sheetRef });
  return (
    <>
      <div className={`cosmicx-sheet-backdrop ${open ? "open" : ""}`} onClick={onClose} />
      <div ref={sheetRef} className={`cosmicx-sheet cosmicx-queue-sheet ${open ? "open" : ""}`} aria-hidden={!open}>
        <div
          className="cosmicx-sheet-head"
          onPointerDown={swipeDown.onPointerDown} onPointerMove={swipeDown.onPointerMove}
          onPointerUp={swipeDown.onPointerUp} onPointerCancel={swipeDown.onPointerCancel}
        >
          <button className="cosmicx-icon-btn" onClick={onClose} aria-label={t("close")}><ChevronDown size={22} /></button>
          <span className="eyebrow">{t("tabQueue")}</span>
          <span style={{ width: 38 }} />
        </div>
        <div className="cosmicx-queue-tabs">
          <button className={tab === "queue" ? "active" : ""} onClick={() => setTab("queue")}>{t("tabQueue")}</button>
          <button className={tab === "played" ? "active" : ""} onClick={() => setTab("played")}>{t("playedLabel")}</button>
        </div>
        <div className="cosmicx-sheet-body cosmicx-scroll cosmicx-queue-sheet-body">
          {tab === "queue" ? <QueueBody /> : <QueueHistoryBody />}
        </div>
      </div>
    </>
  );
}

export function RightPanel() {
  const { room } = usePlayer();
  const {
    sidebarQueueOpen, closeSidebarQueue, sidebarLyricsOpen, closeSidebarLyrics, t,
    rightPanelWidth, setRightPanelWidth, rightPanelCollapsed, toggleRightPanelCollapsed,
    rightPanelPeek, setRightPanelPeek,
  } = useUI();
  const [tab, setTab] = useState("now");
  useEffect(() => { if (room) setTab("room"); }, [!!room]);

  const { onDragStart, isDragging } = usePanelResize({
    width: rightPanelWidth, setWidth: setRightPanelWidth, min: RIGHTPANEL_MIN_W, max: RIGHTPANEL_MAX_W, side: "right",
  });

  const resizeHandle = (
    <div
      className={`cosmicx-resize-handle left ${isDragging ? "active" : ""}`}
      onMouseDown={onDragStart}
      onTouchStart={onDragStart}
    >
      <span className="cosmicx-resize-grip"><GripVertical size={12} /></span>
    </div>
  );
  const bodyContent = sidebarLyricsOpen ? (
    <>
      <div className="cosmicx-rightpanel-tabs">
        <button
          className="cosmicx-panel-icon-btn"
          onClick={toggleRightPanelCollapsed}
          aria-label={t("collapsePanel", "Tutup panel")}
          title={t("collapsePanel", "Tutup panel")}
        >
          <PanelRight size={18} />
        </button>
        <span className="cosmicx-rightpanel-title">{t("lyrics")}</span>
        <button className="cosmicx-icon-btn sm" onClick={closeSidebarLyrics} aria-label={t("close")}><X size={16} /></button>
      </div>
      <div className="cosmicx-rightpanel-body is-lyrics">
        <SidebarLyricsPanel />
      </div>
    </>
  ) : sidebarQueueOpen ? (
    <>
      <div className="cosmicx-rightpanel-tabs">
        <button
          className="cosmicx-panel-icon-btn"
          onClick={toggleRightPanelCollapsed}
          aria-label={t("collapsePanel", "Tutup panel")}
          title={t("collapsePanel", "Tutup panel")}
        >
          <PanelRight size={18} />
        </button>
        <span className="cosmicx-rightpanel-title">{t("lyricsQueueBtn")}</span>
        <button className="cosmicx-icon-btn sm" onClick={closeSidebarQueue} aria-label={t("close")}><X size={16} /></button>
      </div>
      <div className="cosmicx-rightpanel-body cosmicx-scroll">
        <SidebarQueuePanel />
      </div>
    </>
  ) : (
    <>
      <div className="cosmicx-rightpanel-tabs">
        <button
          className="cosmicx-panel-icon-btn"
          onClick={toggleRightPanelCollapsed}
          aria-label={t("collapsePanel", "Tutup panel")}
          title={t("collapsePanel", "Tutup panel")}
        >
          <PanelRight size={18} />
        </button>
        {!room && tab === "now" && <RightPanelSourceLabel />}
        {room && (
          <>
            <button className={`cosmicx-rightpanel-tab-icon ${tab === "now" ? "active" : ""}`} onClick={() => setTab("now")} aria-label={t("tabNowPlaying")} title={t("tabNowPlaying")}><Music2 size={15} /></button>
            <button className={tab === "room" ? "active" : ""} onClick={() => setTab("room")}>{t("tabRoom")}</button>
          </>
        )}
      </div>
      <div className="cosmicx-rightpanel-body cosmicx-scroll">
        {tab === "now" && <NowPlayingPane />}
        {tab === "room" && room && <RoomPane />}
      </div>
    </>
  );

  if (rightPanelCollapsed) {
    return (
      <aside className="cosmicx-rightpanel cosmicx-rightpanel-collapsed">
        <button
          type="button"
          className="cosmicx-rightpanel-rail"
          onClick={toggleRightPanelCollapsed}
          onMouseEnter={() => setRightPanelPeek(true)}
          onMouseLeave={() => setRightPanelPeek(false)}
          onFocus={() => setRightPanelPeek(true)}
          onBlur={() => setRightPanelPeek(false)}
          aria-label={t("expandPanel", "Buka panel")}
          title={t("expandPanel", "Buka panel")}
        >
          <span className="cosmicx-rightpanel-rail-peek-wrap">
            <span className="cosmicx-rightpanel-rail-peek" style={{ width: rightPanelWidth }}>{bodyContent}</span>
          </span>
          <span className="cosmicx-rightpanel-rail-arrow-wrap">
            <span className="cosmicx-rightpanel-rail-arrow">
              <ChevronRight size={16} className="arrow-idle" />
              <ChevronLeft size={16} className="arrow-hover" />
            </span>
          </span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="cosmicx-rightpanel">
      {bodyContent}
      {resizeHandle}
    </aside>
  );
}

function PlayingFromLabel() {
  const { playSource } = usePlayer();
  const { t } = useUI();
  if (playSource?.type !== "library" || !playSource.label) return null;
  return (
    <div className="cosmicx-nowplaying-source">
      <Library size={12} />
      <span>{t("playingFromLabel")} <strong>{playSource.label}</strong></span>
    </div>
  );
}
function RightPanelSourceLabel() {
  const { playSource } = usePlayer();
  if (playSource?.type !== "library" || !playSource.label) return null;
  return (
    <span className="cosmicx-rightpanel-source">
      <Library size={12} />
      <span>{playSource.label}</span>
    </span>
  );
}

function useArtistAbout(track) {
  const [artist, setArtist] = useState(null);
  const hasId = !!track?.artist?.id;
  const artistKey = track?.artist?.id || track?.artist?.name || null;
  const artistName = track?.artist?.name || null;

  useEffect(() => {
    setArtist(null);
    if (!artistKey) return;
    let alive = true;
    import("./lib/api.js").then(({ Api }) => {
      Api.artist(artistKey).then((res) => {
        if (!alive) return;
        if (!hasId && res?.name && !isRelevantArtistMatch(res.name, artistName)) {
          setArtist(null);
          return;
        }
        setArtist(res);
      }).catch(() => { if (alive) setArtist(null); });
    });
    return () => { alive = false; };
  }, [artistKey, hasId, artistName]);

  return artist;
}

export function AboutArtistSection({ track, onNavigate, glass = false }) {
  const artist = useArtistAbout(track);
  const { navigate } = useRouter();
  const { t, settings } = useUI();
  const { followedArtistIds, toggleFollowArtist } = usePlayer();
  const following = !!artist?.id && followedArtistIds.has(String(artist.id));

  if (!track?.artist || !artist) return null;

  const goToArtist = () => {
    navigate("artist", { params: { id: artist.id || artist.name } });
    onNavigate?.();
  };

  const handleFollow = (e) => {
    e.stopPropagation();
    toggleFollowArtist(artist);
  };

  const artBg = artist.banner || artist.image;

  return (
    <div className={`cosmicx-nowplaying-about ${glass ? "is-glass" : ""}`}>
      {glass && artBg && (
        <div className="cosmicx-nowplaying-about-glassbg" aria-hidden="true">
          <SmartCover src={artBg} seed={"glassbg" + (artist.id || artist.name)} size={120} radius={0} style={{ width: "100%", height: "100%" }} />
        </div>
      )}
      <button type="button" className="cosmicx-nowplaying-about-banner" onClick={goToArtist} aria-label={artist.name}>
        {artBg && (
          <SmartCover src={artBg} seed={"banner" + (artist.id || artist.name)} size={480} radius={0} style={{ width: "100%", height: "100%" }} />
        )}
        <div className="cosmicx-nowplaying-about-banner-fade" />
        <span className="cosmicx-nowplaying-about-eyebrow">{t("aboutArtistLabel")}</span>
      </button>
      <div className="cosmicx-nowplaying-about-body">
        <button type="button" className="cosmicx-nowplaying-about-name" onClick={goToArtist}>{artist.name}</button>
        <div className="cosmicx-nowplaying-about-row">
          {artist.listeners != null && (
            <span className="cosmicx-nowplaying-about-listeners">{artist.listeners.toLocaleString(settings.language === "en" ? "en-US" : "id-ID")} {t("listenersMonthly")}</span>
          )}
          <button type="button" className={following ? "cosmicx-chip active" : "cosmicx-btn-ghost sm"} onClick={handleFollow}>
            {following ? <><Check size={13} /> {t("following")}</> : t("follow")}
          </button>
        </div>
        {artist.bio && <p className="cosmicx-nowplaying-about-bio">{artist.bio}</p>}
      </div>
    </div>
  );
}
const descriptionFetchCache = new Map();
function useTrackDescription(track) {
  const videoId = track?.videoId || track?.id || null;
  const hasOwnDescription = !!track?.description;
  const [fetchedDescription, setFetchedDescription] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setFetchedDescription(null);
    if (hasOwnDescription || !videoId) return;

    let alive = true;
    const applyResult = (description) => {
      if (alive) { setFetchedDescription(description); setLoading(false); }
    };

    const cached = descriptionFetchCache.get(videoId);
    if (cached !== undefined) {
      if (cached && typeof cached.then === "function") {
        setLoading(true);
        cached.then(applyResult);
      } else {
        applyResult(cached);
      }
      return () => { alive = false; };
    }

    setLoading(true);
    const promise = import("./lib/api.js")
      .then(({ Api }) => Api.trackDescription(videoId))
      .then((r) => r?.description || null)
      .catch(() => null);
    descriptionFetchCache.set(videoId, promise);
    promise.then((description) => {
      if (description == null) descriptionFetchCache.delete(videoId);
      else descriptionFetchCache.set(videoId, description);
      applyResult(description);
    });

    return () => { alive = false; };
  }, [videoId, hasOwnDescription]);

  return useMemo(() => {
    const raw = track?.description || fetchedDescription || null;
    const description = raw ? raw.replace(/YouTube/gi, "cosmicx") : null;
    return {
      hasAnything: !!description,
      loading,
      title: track?.title || "",
      description,
    };
  }, [track, fetchedDescription, loading]);
}
function CreditsCard({ track, glass = false }) {
  const { t, openCredits } = useUI();
  const { description, loading } = useTrackDescription(track);

  if (!description && !loading) return null;

  const preview = description && description.length > 220
    ? `${description.slice(0, 220).trimEnd()}…`
    : description;

  return (
    <div className={`cosmicx-credits-card ${glass ? "is-glass" : ""}`}>
      <div className="cosmicx-credits-card-head">
        <span className="cosmicx-credits-card-title">{t("descriptionLabel")}</span>
        <button type="button" className="cosmicx-credits-showall" onClick={() => openCredits(track)}>{t("showAllLabel")}</button>
      </div>
      <div className="cosmicx-credits-card-list">
        {preview
          ? <div className="cosmicx-credits-card-description">{preview}</div>
          : <div className="cosmicx-credits-card-description cosmicx-credits-card-description--loading">{t("loading")}</div>}
      </div>
    </div>
  );
}
export function CreditsModal() {
  const { creditsTrack, closeCredits, t, pushToast } = useUI();
  if (!creditsTrack) return null;
  const { title, description, loading } = useTrackDescription(creditsTrack);

  const copy = () => {
    if (!description) return;
    navigator.clipboard?.writeText(description);
    pushToast(t("copiedToClipboard"));
  };

  return (
    <div className="cosmicx-modal-backdrop" onClick={closeCredits}>
      <div className="cosmicx-modal cosmicx-credits-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cosmicx-modal-head">
          <div className="cosmicx-modal-title">{t("descriptionLabel")}</div>
          <button className="cosmicx-icon-btn sm" onClick={closeCredits} aria-label={t("close")}><X size={17} /></button>
        </div>
        <div className="cosmicx-credits-modal-body cosmicx-scroll">
          <div className="cosmicx-credits-modal-song">{title}</div>

          {description && <div className="cosmicx-credits-modal-description">{description}</div>}
          {!description && loading && <div className="cosmicx-credits-modal-description cosmicx-credits-modal-description--loading">{t("loading")}</div>}
          {!description && !loading && <div className="cosmicx-credits-modal-description cosmicx-credits-modal-description--empty">{t("descriptionUnavailable")}</div>}

          {description && (
            <button type="button" className="cosmicx-credits-copy-btn" onClick={copy}>
              <Copy size={14} /> {t("copyLabel")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function NextUpPreview({ compact }) {
  const { upNext, suggestedQueue, next, promoteSuggestion } = usePlayer();
  const { t } = useUI();
  const queueTrack = upNext[0];
  const track = queueTrack || suggestedQueue[0];
  if (!track) return null;

  const isFromQueue = !!queueTrack;
  const handleClick = () => {
    if (isFromQueue) { next(); return; }
    promoteSuggestion(track);
  };

  return (
    <div className={`cosmicx-nextup ${compact ? "compact" : ""}`}>
      <button type="button" className="cosmicx-nextup-row" onClick={handleClick}>
        <div className="cosmicx-nextup-label eyebrow">
          {isFromQueue ? <ListMusic size={12} /> : <Radio size={12} />}
          <span>{isFromQueue ? t("nextInQueueLabel") : t("nextRecommendationLabel")}</span>
        </div>
        <div className="cosmicx-nextup-row-main">
          <QueueTrackMeta track={track} />
          <ChevronRight size={16} className="cosmicx-nextup-chevron" />
        </div>
      </button>
    </div>
  );
}

export function QueueTrackMeta({ track }) {
  return (
    <div className="cosmicx-queue-meta">
      <SmartCover src={track.cover} seed={track.id + track.title} size={44} radius={6} style={{ width: 44, height: 44 }} />
      <div className="txt">
        <MarqueeText
          as="span"
          className="t"
          text={track.title}
          prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
        />
        <span className="a">{track.artist?.name || "\u2014"}</span>
      </div>
    </div>
  );
}

function QueueNowPlayingRow({ track }) {
  const { isPlaying, liked, toggleLike } = usePlayer();
  const { t } = useUI();
  const isLiked = liked.has(String(track.videoId || track.id));
  return (
    <div className="cosmicx-queue-row is-current">
      <span className="cosmicx-queue-eq"><EqBars playing={isPlaying} /></span>
      <QueueTrackMeta track={track} />
      <div className="cosmicx-queue-row-actions">
        <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={() => toggleLike(track)} aria-label={t("like")}>
          <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
        </button>
      </div>
    </div>
  );
}

function QueueHistoryRow({ track, onSelect }) {
  const { liked, toggleLike } = usePlayer();
  const { t } = useUI();
  const isLiked = liked.has(String(track.videoId || track.id));
  return (
    <div className="cosmicx-queue-row is-history" onClick={onSelect}>
      <QueueTrackMeta track={track} />
      <div className="cosmicx-queue-row-actions">
        <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={(e) => { e.stopPropagation(); toggleLike(track); }} aria-label={t("like")}>
          <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
        </button>
      </div>
    </div>
  );
}

export function QueueUpNextList({ items }) {
  const { moveQueueItem, removeFromQueue, selectQueuePosition, posInOrder, liked, toggleLike } = usePlayer();
  const { t } = useUI();
  const [dragIndex, setDragIndex] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [dragDeltaY, setDragDeltaY] = useState(0);
  const dragMeta = useRef({ startY: 0, rowHeight: 60 });

  const endDrag = (commit) => {
    if (commit && dragIndex !== null && overIndex !== null && dragIndex !== overIndex) {
      moveQueueItem(dragIndex, overIndex);
    }
    setDragIndex(null);
    setOverIndex(null);
    setDragDeltaY(0);
  };

  const handlePointerDown = (e, index) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const row = e.currentTarget.closest(".cosmicx-queue-row");
    dragMeta.current.startY = e.clientY;
    dragMeta.current.rowHeight = row?.getBoundingClientRect().height || 60;
    setDragIndex(index);
    setOverIndex(index);
  };
  const handlePointerMove = (e) => {
    if (dragIndex === null) return;
    const deltaY = e.clientY - dragMeta.current.startY;
    setDragDeltaY(deltaY);
    const shift = Math.round(deltaY / dragMeta.current.rowHeight);
    const next = clamp(dragIndex + shift, 0, items.length - 1);
    if (next !== overIndex) setOverIndex(next);
  };

  return (
    <div className="cosmicx-queue-list">
      {items.map((tr, i) => {
        const isDragging = dragIndex === i;
        let offsetPct = 0;
        if (dragIndex !== null && !isDragging) {
          if (dragIndex < overIndex && i > dragIndex && i <= overIndex) offsetPct = -100;
          else if (dragIndex > overIndex && i >= overIndex && i < dragIndex) offsetPct = 100;
        }
        const isLiked = liked.has(String(tr.videoId || tr.id));
        const style = isDragging
          ? { transform: `translateY(${dragDeltaY}px)` }
          : offsetPct
            ? { transform: `translateY(${offsetPct}%)` }
            : undefined;
        return (
          <div key={`${tr.id}-${i}`} className={`cosmicx-queue-row is-upnext ${isDragging ? "is-dragging" : ""}`} style={style}>
            <button
              className="cosmicx-queue-handle"
              onPointerDown={(e) => handlePointerDown(e, i)}
              onPointerMove={handlePointerMove}
              onPointerUp={() => endDrag(true)}
              onPointerCancel={() => endDrag(false)}
              aria-label={t("dragToReorder")}
            >
              <GripVertical size={15} />
            </button>
            <div className="cosmicx-queue-clickzone" onClick={() => selectQueuePosition(posInOrder + 1 + i)}>
              <QueueTrackMeta track={tr} />
            </div>
            <div className="cosmicx-queue-row-actions">
              <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={() => toggleLike(tr)} aria-label={t("like")}>
                <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
              </button>
              <button className="cosmicx-icon-btn sm" onClick={() => removeFromQueue(i)} aria-label={t("removeFromQueue")}>
                <X size={14} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function QueueSuggestedRow({ track, onAdd }) {
  const { liked, toggleLike } = usePlayer();
  const { t } = useUI();
  const isLiked = liked.has(String(track.videoId || track.id));
  return (
    <div className="cosmicx-queue-row is-suggested">
      <QueueTrackMeta track={track} />
      <div className="cosmicx-queue-row-actions">
        <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={() => toggleLike(track)} aria-label={t("like")}>
          <Heart size={14} fill={isLiked ? "currentColor" : "none"} />
        </button>
        <button className="cosmicx-icon-btn sm" onClick={onAdd} aria-label={t("menuAddQueue")}>
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}

export function QueueBody() {
  const { currentTrack, upNext, clearUpNext, suggestedQueue, promoteSuggestion, room } = usePlayer();
  const { t } = useUI();

  if (!currentTrack) {
    return <div className="cosmicx-empty"><StarMark size={34} color="var(--ink-faint)" /><div className="title">{t("queueEmpty")}</div><div className="sub">{t("queueEmptySub")}</div></div>;
  }

  return (
    <>
      <div className="cosmicx-queue-section">
        <div className="cosmicx-drawer-sub eyebrow">{t("nowPlaying")}</div>
        <div className="cosmicx-queue-card cosmicx-queue-now-card">
          <QueueNowPlayingRow track={currentTrack} />
        </div>
      </div>

      <div className="cosmicx-queue-section">
        <div className="cosmicx-drawer-sub eyebrow cosmicx-queue-upnext-head">
          <span>{t("upNextLabel")}{upNext.length > 0 ? ` \u00b7 ${upNext.length}` : ""}</span>
          {upNext.length > 0 && (
            <button className="cosmicx-queue-clear" onClick={clearUpNext}><Trash2 size={12} /> {t("clearQueue")}</button>
          )}
        </div>
        {upNext.length > 0 ? (
          <div className="cosmicx-queue-card">
            <QueueUpNextList items={upNext} />
          </div>
        ) : (
          <div className="cosmicx-queue-empty-hint">{t("queueUpNextEmpty")}</div>
        )}
      </div>

      {!room && suggestedQueue.length > 0 && (
        <div className="cosmicx-queue-section">
          <div className="cosmicx-drawer-sub eyebrow cosmicx-queue-suggested-head">
            <Radio size={12} /><span>{t("suggestedSongsLabel")}</span>
          </div>
          <div className="cosmicx-queue-suggested-hint">{t("suggestedSongsHint")}</div>
          <div className="cosmicx-queue-card cosmicx-queue-suggested-card">
            <QueueSuggestedRow track={suggestedQueue[0]} onAdd={() => promoteSuggestion(suggestedQueue[0])} />
          </div>
        </div>
      )}
    </>
  );
}

export function QueueHistoryBody() {
  const { history, selectQueuePosition } = usePlayer();
  const { t } = useUI();
  const recent = history.slice().reverse();

  if (recent.length === 0) {
    return <div className="cosmicx-empty"><StarMark size={34} color="var(--ink-faint)" /><div className="title">{t("playedLabel")}</div><div className="sub">{t("noRecentlyPlayed")}</div></div>;
  }

  return (
    <div className="cosmicx-queue-section">
      <div className="cosmicx-queue-card cosmicx-queue-history-card">
        {recent.map((tr, i) => (
          <QueueHistoryRow key={`h-${tr.id}-${i}`} track={tr} onSelect={() => selectQueuePosition(history.length - 1 - i)} />
        ))}
      </div>
    </div>
  );
}

/* ===== Panel antrean desktop ala Apple Music: kolom kaca setinggi layar di kanan ===== */
function AmQueueRow({ track, index, handlers, dragging, style, onPlay, onRemove, onAdd, history = false }) {
  const { t } = useUI();
  return (
    <div className={`am-q-row ${dragging ? "is-dragging" : ""} ${history ? "is-history" : ""}`} style={style} data-am-row>
      {handlers && (
        <button type="button" className="am-q-grip" aria-label={t("dragToReorder")}
          onPointerDown={(e) => handlers.down(e, index)} onPointerMove={handlers.move}
          onPointerUp={handlers.up} onPointerCancel={handlers.cancel}>
          <GripVertical size={14} />
        </button>
      )}
      <button type="button" className="am-q-main" onClick={onPlay}>
        <span className="am-q-thumb">
          <SmartCover src={track.cover} seed={track.id + track.title} size={40} radius={4} style={{ width: 40, height: 40 }} />
        </span>
        <span className="am-q-meta">
          <span className="am-q-title">
            <span className="am-q-title-text">{track.title}</span>
            {track.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
          </span>
          <span className="am-q-artist">{track.artist?.name || "\u2014"}</span>
        </span>
        <span className="am-q-dur">{formatDuration(track.duration)}</span>
      </button>
      {onRemove && (
        <button type="button" className="am-q-act" onClick={onRemove} aria-label={t("removeFromQueue")}><X size={14} /></button>
      )}
      {onAdd && (
        <button type="button" className="am-q-act is-visible" onClick={onAdd} aria-label={t("menuAddQueue")}><Plus size={14} /></button>
      )}
    </div>
  );
}

export function AmQueuePanel({ open, onClose }) {
  const { t } = useUI();
  const {
    currentTrack, upNext, history, clearUpNext, selectQueuePosition, posInOrder,
    removeFromQueue, moveQueueItem, suggestedQueue, promoteSuggestion, room,
  } = usePlayer();
  const [view, setView] = useState("queue");
  const [dragIndex, setDragIndex] = useState(null);
  const [overIndex, setOverIndex] = useState(null);
  const [dragDeltaY, setDragDeltaY] = useState(0);
  const dragMeta = useRef({ startY: 0, rowHeight: 56 });

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  useEffect(() => { if (!open) setView("queue"); }, [open]);

  const endDrag = (commit) => {
    if (commit && dragIndex !== null && overIndex !== null && dragIndex !== overIndex) moveQueueItem(dragIndex, overIndex);
    setDragIndex(null); setOverIndex(null); setDragDeltaY(0);
  };
  const handlers = {
    down: (e, index) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const row = e.currentTarget.closest("[data-am-row]");
      dragMeta.current.startY = e.clientY;
      dragMeta.current.rowHeight = row?.getBoundingClientRect().height || 56;
      setDragIndex(index); setOverIndex(index);
    },
    move: (e) => {
      if (dragIndex === null) return;
      const dy = e.clientY - dragMeta.current.startY;
      setDragDeltaY(dy);
      const nxt = clamp(dragIndex + Math.round(dy / dragMeta.current.rowHeight), 0, upNext.length - 1);
      if (nxt !== overIndex) setOverIndex(nxt);
    },
    up: () => endDrag(true),
    cancel: () => endDrag(false),
  };

  const recent = history.slice().reverse();
  const showHistory = view === "history";
  const title = showHistory ? t("playedLabel") : t("upNextLabel");

  return (
    <aside className={`am-queue ${open ? "is-open" : ""}`} aria-hidden={!open} aria-label={title}>
      <div className="am-queue-head">
        <h2 className="am-queue-title">{title}</h2>
        <div className="am-queue-head-actions">
          {!showHistory && upNext.length > 0 && (
            <button type="button" className="am-queue-clear" onClick={clearUpNext}>{t("clearQueue")}</button>
          )}
          {(showHistory || history.length > 0) && (
            <button type="button" className={`am-queue-iconbtn ${showHistory ? "is-on" : ""}`}
              onClick={() => setView(showHistory ? "queue" : "history")}
              aria-label={showHistory ? t("tabQueue") : t("playedLabel")} title={showHistory ? t("tabQueue") : t("playedLabel")}>
              {showHistory ? <ListMusic size={16} /> : <Clock size={16} />}
            </button>
          )}
        </div>
      </div>

      <div className="am-queue-body cosmicx-scroll">
        {!currentTrack && !showHistory ? (
          <div className="am-queue-empty">{t("queueEmpty")}</div>
        ) : showHistory ? (
          recent.length > 0 ? recent.map((tr, i) => (
            <AmQueueRow key={`h-${tr.id}-${i}`} track={tr} history onPlay={() => selectQueuePosition(history.length - 1 - i)} />
          )) : <div className="am-queue-empty">{t("noRecentlyPlayed")}</div>
        ) : (
          <>
            {upNext.length > 0 ? upNext.map((tr, i) => {
              const isDragging = dragIndex === i;
              let offsetPct = 0;
              if (dragIndex !== null && !isDragging) {
                if (dragIndex < overIndex && i > dragIndex && i <= overIndex) offsetPct = -100;
                else if (dragIndex > overIndex && i >= overIndex && i < dragIndex) offsetPct = 100;
              }
              const style = isDragging ? { transform: `translateY(${dragDeltaY}px)` } : offsetPct ? { transform: `translateY(${offsetPct}%)` } : undefined;
              return (
                <AmQueueRow
                  key={`${tr.id}-${i}`} track={tr} index={i} handlers={handlers} dragging={isDragging} style={style}
                  onPlay={() => selectQueuePosition(posInOrder + 1 + i)} onRemove={() => removeFromQueue(i)}
                />
              );
            }) : <div className="am-queue-empty">{t("queueUpNextEmpty")}</div>}

            {!room && suggestedQueue.length > 0 && (
              <>
                <div className="am-queue-sub">{t("suggestedSongsLabel")}</div>
                <AmQueueRow track={suggestedQueue[0]} onPlay={() => promoteSuggestion(suggestedQueue[0])} onAdd={() => promoteSuggestion(suggestedQueue[0])} />
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

function NowPlayingPane() {
  const { currentTrack, isPreviewClip, isPlaying } = usePlayer();
  const { t, settings } = useUI();
  const { name: routeName } = useRouter();
  const isArtistView = routeName === "artist";
  const reduceMotion = !!settings.reducedMotion || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (!currentTrack) return <div className="cosmicx-empty"><StarMark size={34} color="var(--ink-faint)" /><div className="title">{t("nothingPlaying")}</div></div>;
  return (
    <div className="cosmicx-nowplaying-pane">
      <AnimatedCover
        src={currentTrack.cover} seed={currentTrack.id + currentTrack.title} size={240} radius={16}
        style={{ width: "100%", height: "auto", aspectRatio: "1 / 1" }}
        song={currentTrack.title} artist={currentTrack.artist?.name}
        animated={!!settings.animatedArtwork} reduceMotion={reduceMotion}
        active={isPlaying}
      />
      <MarqueeText
        as="div"
        className="t"
        text={currentTrack.title}
        prefix={currentTrack.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
        always
      />
      <MarqueeText as="div" className="a" text={currentTrack.artist?.name || ""} always />
      {isPreviewClip && <div className="eyebrow" style={{ marginTop: 10 }}>{t("officialPreview")}</div>}
      <AboutArtistSection track={currentTrack} glass={isArtistView} />
      <CreditsCard track={currentTrack} glass={isArtistView} />
      <NextUpPreview compact />
    </div>
  );
}

const CHAT_EMOJIS = ["👍", "❤️", "🔥", "😂", "🎉"];

export function RoomChat() {
  const { room, chatMessages, sendChatMessage, addToQueueEnd } = usePlayer();
  const { authUser, t, pushToast } = useUI();
  const [draft, setDraft] = useState("");
  const [songPanelOpen, setSongPanelOpen] = useState(false);
  const [songQuery, setSongQuery] = useState("");
  const [songResults, setSongResults] = useState([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [confirmSongId, setConfirmSongId] = useState(null);
  const listRef = useRef(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chatMessages.length, songPanelOpen]);

  useEffect(() => {
    if (!songPanelOpen) return undefined;
    if (!songQuery.trim()) { setSongResults([]); return undefined; }
    const timer = setTimeout(() => {
      import("./lib/api.js")
        .then(({ Api }) => Api.quickSongs(songQuery, 5))
        .then((r) => setSongResults((r || []).slice(0, 5)))
        .catch(() => setSongResults([]));
    }, 280);
    return () => clearTimeout(timer);
  }, [songQuery, songPanelOpen]);

  const handleSend = () => {
    const text = draft.trim();
    if (!text || !room) return;
    sendChatMessage(text);
    setDraft("");
  };

  const sendSong = (r) => {
    sendChatMessage("", {
      song: { videoId: r.videoId, title: r.title, artist: typeof r.artist === "string" ? r.artist : (r.artist?.name || null), cover: r.cover || r.thumbnail || null, duration: r.duration || null, explicit: !!r.explicit },
    });
    setSongQuery("");
    setSongResults([]);
    setSongPanelOpen(false);
  };

  const inQueue = (videoId) => !!(room?.queue || []).some((s) => (s.videoId || s.id) === videoId);

  const handleSongTap = (m) => {
    if (!m.song?.videoId) return;
    if (inQueue(m.song.videoId)) { pushToast(t("alreadyQueued")); return; }
    setConfirmSongId(confirmSongId === m.id ? null : m.id);
  };

  const confirmAdd = (m) => {
    const s = m.song;
    addToQueueEnd({ id: s.videoId, videoId: s.videoId, title: s.title, artist: s.artist ? { name: s.artist } : null, cover: s.cover, duration: s.duration, explicit: !!s.explicit });
    setConfirmSongId(null);
  };

  return (
    <div className="cosmicx-room-chat">
      <div className="cosmicx-chat-messages cosmicx-scroll" ref={listRef}>
        {chatMessages.length === 0 ? (
          <div className="cosmicx-chat-empty">{t("roomChatEmpty")}</div>
        ) : (
          chatMessages.map((m) => {
            const own = authUser && m.userId === authUser.id;
            if (m.type === "emoji") {
              return (
                <div key={m.id} className={`cosmicx-chat-msg ${own ? "own" : ""}`}>
                  {!own && <Avatar user={m} />}
                  <div className="bubble emoji-bubble"><span className="emoji">{m.emoji}</span></div>
                </div>
              );
            }
            if (m.type === "song") {
              const queued = inQueue(m.song?.videoId);
              const sender = m.username ? ` · @${m.username}` : "";
              return (
                <div key={m.id} className={`cosmicx-chat-msg ${own ? "own" : ""}`}>
                  {!own && <Avatar user={m} />}
                  <div className="song-wrap">
                    <button type="button" className={`bubble song-bubble ${queued ? "queued" : ""}`} onClick={() => handleSongTap(m)}>
                      <span className="cover">
                        <SmartCover src={m.song?.cover} seed={m.song?.videoId || m.id} size={96} radius={8} style={{ width: "100%", height: "100%" }} />
                      </span>
                      <span className="meta">
                        <span className="t">
                          {m.song?.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
                          {m.song?.title}
                        </span>
                        <span className="a">{m.song?.artist || "\u2014"}{sender}</span>
                        {queued && <span className="hint">✓ {t("queuedShort")}</span>}
                      </span>
                      <Play size={13} className="song-play" />
                    </button>
                    {confirmSongId === m.id && (
                      <div className="song-confirm">
                        <button className="yes" onClick={() => confirmAdd(m)}>{t("yesAdd")}</button>
                        <button className="no" onClick={() => setConfirmSongId(null)}>{t("cancel")}</button>
                      </div>
                    )}
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} className={`cosmicx-chat-msg ${own ? "own" : ""}`}>
                {!own && <Avatar user={m} />}
                <div className="bubble">
                  {!own && <span className="who">{m.username}</span>}
                  <span className="txt">{m.text}</span>
                  <span className="time">{formatClockTime(m.createdAt)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {songPanelOpen && (
        <div className="cosmicx-song-panel">
          <div className="cosmicx-song-panel-search">
            <Search size={15} />
            <input
              autoFocus
              placeholder={t("searchSongChat")}
              value={songQuery}
              onChange={(e) => setSongQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setSongPanelOpen(false); }}
            />
          </div>
          {songResults.map((r) => (
            <button key={r.videoId} type="button" className="cosmicx-song-panel-row" onClick={() => sendSong(r)}>
              <SmartCover src={r.thumbnail} seed={r.videoId} size={72} radius={5} style={{ width: 36, height: 36 }} />
              <span className="meta">
                <span className="t">
                  {r.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
                  {r.title}
                </span>
                <span className="a">{r.artist}</span>
              </span>
              <Plus size={15} />
            </button>
          ))}
        </div>
      )}

      {emojiOpen && (
        <div className="cosmicx-emoji-pop">
          {CHAT_EMOJIS.map((e) => (
            <button key={e} type="button" onClick={() => { sendChatMessage("", { emoji: e }); setEmojiOpen(false); }}>{e}</button>
          ))}
        </div>
      )}

      <div className="cosmicx-chat-input-row">
        <button
          className={`cosmicx-icon-btn ${songPanelOpen ? "active" : ""}`}
          onClick={() => { setSongPanelOpen((v) => !v); setEmojiOpen(false); }}
          aria-label={t("sendSong")}
          title={t("sendSong")}
        >
          <Music2 size={16} />
        </button>
        <button
          className={`cosmicx-icon-btn ${emojiOpen ? "active" : ""}`}
          onClick={() => { setEmojiOpen((v) => !v); setSongPanelOpen(false); }}
          aria-label="Emoji"
        >
          <Smile size={16} />
        </button>
        <input
          className="cosmicx-input cosmicx-chat-input"
          placeholder={t("chatPlaceholder")}
          value={draft}
          maxLength={500}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleSend(); } }}
        />
        <button className="cosmicx-icon-btn" onClick={handleSend} disabled={!draft.trim()} aria-label={t("send")}>
          <Send size={16} />
        </button>
      </div>
    </div>
  );
}

function RoomPane() {
  const { room, leaveRoom } = usePlayer();
  const { navigate } = useRouter();
  const { t } = useUI();
  if (!room) return null;
  return (
    <div className="cosmicx-room-pane">
      <div className="cosmicx-room-pane-head">
        <div>
          <div className="t">{room.name}</div>
          <div className="eyebrow">{room.isPublic ? <><Globe size={11} /> {t("public")}</> : <><Lock size={11} /> {t("private")}</>}{` \u00b7 ${t("createdAt")} ${relativeTime(room.createdAt)}`}</div>
        </div>
        <button className="cosmicx-btn-ghost" onClick={() => { leaveRoom(); navigate("roomLobby"); }}>{t("leave")}</button>
      </div>
      <div className="cosmicx-drawer-sub eyebrow">{t("listeningNow")} ({room.members?.length || 0})</div>
      <div className="cosmicx-room-members">
        {room.members?.map((m) => (
          <div key={m.id} className="cosmicx-room-member">
            <Avatar user={m} />
            <span className="name">{m.username}</span>
            {m.isHost && <Crown size={13} color="var(--gold, var(--berry))" />}
          </div>
        ))}
      </div>
      {room.hostOnlyControl && <div className="cosmicx-room-note" style={{ marginTop: 14 }}>{t("hostOnlyNotice")}</div>}
    </div>
  );
}

const NAV_ITEMS = [
  { route: "home", labelKey: "navHome", icon: HomeIcon, flag: "showNavHome" },
  { route: "shorts", labelKey: "navShorts", icon: Film, flag: "showNavShorts" },
  { route: "search", labelKey: "navSearch", icon: Search, flag: "showNavSearch" },
  { route: "library", labelKey: "navLibrary", icon: Library, flag: "showNavLibrary" },
  { route: "roomLobby", labelKey: "navRooms", icon: Users, flag: "showNavRooms" },
];

export function Sidebar() {
  const { name, params, navigate } = useRouter();
  const {
    authUser, login, t,
    sidebarWidth, setSidebarWidth, sidebarCollapsed, toggleSidebarCollapsed,
    settings, pushToast,
  } = useUI();
  const { playlists, createPlaylist, liked, followedArtists, savedAlbums } = usePlayer();
  const tt = (id, en) => trLang(settings, id, en);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState("default");
  const [moreOpen, setMoreOpen] = useState(false);
  const createRef = useRef(null);
  const searchRef = useRef(null);
  const moreRef = useRef(null);

  usePlaylistDetails(playlists);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const onDown = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setMoreOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [moreOpen]);

  useEffect(() => { if (creating) createRef.current?.focus(); }, [creating]);
  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);

  const createGuard = useRef(false);
  const submitCreate = async () => {
    if (createGuard.current) return;
    const val = newName.trim();
    setNewName("");
    setCreating(false);
    if (!val) return;
    createGuard.current = true;
    try {
      const id = await createPlaylist(val);
      if (id) navigate("playlist", { params: { id } });
    } finally {
      createGuard.current = false;
    }
  };
  const startCreate = () => {
    if (sidebarCollapsed) toggleSidebarCollapsed();
    setFilter((f) => (f === "albums" || f === "artists" ? "all" : f));
    setCreating(true);
  };

  useEffect(() => {
    if (!settings.donationReminders) return undefined;
    const KEY = "cosmicx_last_donation_nudge";
    const DAY = 24 * 60 * 60 * 1000;
    const last = Number(localStorage.getItem(KEY) || 0);
    if (Date.now() - last < 3 * DAY) return undefined;
    const timer = setTimeout(() => {
      pushToast(t("language") === "en" ? "Enjoying Cosmicx? Consider supporting the project ❤️" : "Suka pakai Cosmicx? Yuk bantu dukung proyek ini ❤️");
      localStorage.setItem(KEY, String(Date.now()));
    }, 45000);
    return () => clearTimeout(timer);
  }, [settings.donationReminders, pushToast, t]);

  const { onDragStart, isDragging } = usePanelResize({
    width: sidebarWidth, setWidth: setSidebarWidth, min: SIDEBAR_MIN_W, max: SIDEBAR_MAX_W, side: "left",
  });

  const replayYear = replaySeasonYear();
  const allNav = NAV_ITEMS.filter(({ flag }) => settings?.[flag] !== false).flatMap((item) => (
    item.route === "home" && replayYear ? [item, { route: "replay", labelKey: "navReplay", icon: Sparkles, flag: null }] : [item]
  ));
  const topNav = sidebarCollapsed ? allNav : allNav.filter((i) => i.route !== "library");

  const songsWord = t("songsCount");
  const items = useMemo(() => {
    const list = [];
    list.push({
      key: "liked", kind: "playlist", pinned: true, liked: true, to: "liked", params: undefined,
      title: t("navLikedSongs"), sub: `${t("playlistLabel")} · ${liked.size} ${songsWord}`,
      active: name === "liked",
    });
    playlists.forEach((pl) => {
      list.push({
        key: `pl${pl.id}`, kind: "playlist", to: "playlist", params: { id: pl.id }, playlist: pl,
        title: pl.name, sub: `${t("playlistLabel")} · ${playlistCount(pl)} ${songsWord}`,
        active: name === "playlist" && String(params?.id) === String(pl.id),
      });
    });
    (savedAlbums || []).forEach((al) => {
      list.push({
        key: `al${al.id}`, kind: "album", to: "album", params: { id: al.id }, cover: al.cover,
        title: al.title, sub: `${t("albumLabel")} · ${al.artist?.name || al.artistLine || ""}`.replace(/ · $/, ""),
        active: name === "album" && String(params?.id) === String(al.id),
      });
    });
    (followedArtists || []).forEach((a) => {
      list.push({
        key: `ar${a.id}`, kind: "artist", to: "artist", params: { id: a.id }, cover: a.image, round: true,
        title: a.name, sub: t("artistLabel"),
        active: name === "artist" && String(params?.id) === String(a.id),
      });
    });
    return list;
  }, [playlists, savedAlbums, followedArtists, liked, name, params, t, songsWord]);

  const visible = useMemo(() => {
    const kindOf = { playlists: "playlist", albums: "album", artists: "artist" };
    const needle = query.trim().toLowerCase();
    let out = items.filter((it) => (filter === "all" || it.kind === kindOf[filter]) && (!needle || it.title.toLowerCase().includes(needle)));
    if (sort === "alpha") {
      const pinned = out.filter((it) => it.pinned);
      const rest = out.filter((it) => !it.pinned).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
      out = [...pinned, ...rest];
    }
    return out;
  }, [items, filter, query, sort]);

  const renderCover = (it, size) => {
    if (it.liked) return <LikedCover size={size} radius={6} />;
    if (it.playlist) return <PlaylistCover playlist={it.playlist} size={size} radius={6} />;
    return (
      <span className={`sp-plcover ${it.round ? "is-round" : ""}`} style={{ width: size, height: size, borderRadius: it.round ? "50%" : 6 }} aria-hidden="true">
        <SmartCover src={it.cover} seed={`${it.kind}${it.key}${it.title}`} size={size} radius={0} />
      </span>
    );
  };

  const userChip = authUser ? (
    <Link to="settings" className="sp-user" title={resolveDisplayName(authUser)}>
      <Avatar user={authUser} />
      {!sidebarCollapsed && <span className="sp-user-name">{resolveDisplayName(authUser)}</span>}
    </Link>
  ) : (
    <button className="sp-login" onClick={login} title={t("navLoginDiscord")} aria-label={t("navLoginDiscord")}>
      <LogIn size={15} />{!sidebarCollapsed && <span>{t("navLoginDiscord")}</span>}
    </button>
  );

  if (sidebarCollapsed) {
    return (
      <aside className="cosmicx-sidebar sp-side is-rail">
        <div className="sp-panel sp-nav-panel">
          <nav className="sp-nav">
            {topNav.map(({ route, labelKey, icon: Icon }) => (
              <Link key={route} to={route} className={`sp-nav-item ${name === route || (route === "replay" && name === "replayYear") ? "active" : ""}`} title={t(labelKey)} aria-label={t(labelKey)}>
                <Icon size={22} strokeWidth={name === route ? 2.5 : 2} />
              </Link>
            ))}
          </nav>
        </div>
        <div className="sp-panel sp-lib-panel">
          <div className="sp-rail-head">
            <button className="sp-icon-btn" onClick={toggleSidebarCollapsed} title={tt("Buka sidebar", "Expand sidebar")} aria-label={tt("Buka sidebar", "Expand sidebar")}><PanelLeft size={20} /></button>
            <button className="sp-icon-btn" onClick={startCreate} title={t("createPlaylist")} aria-label={t("createPlaylist")}><Plus size={20} /></button>
          </div>
          <div className="sp-lib-list cosmicx-scroll">
            {items.map((it) => (
              <Link key={it.key} to={it.to} params={it.params} className={`sp-lib-row is-rail ${it.active ? "active" : ""}`} title={it.title} aria-label={it.title}>
                {renderCover(it, 44)}
              </Link>
            ))}
          </div>
          <div className="sp-side-foot is-rail">{userChip}</div>
        </div>
      </aside>
    );
  }

  const chips = [
    ["playlists", tt("Playlist", "Playlists")],
    ["albums", "Album"],
    ["artists", tt("Artis", "Artists")],
  ];
  const showCreateCard = !playlists.length && !query && (filter === "all" || filter === "playlists") && !creating;
  const noResults = !visible.length && !creating && !showCreateCard;

  return (
    <aside className="cosmicx-sidebar sp-side">
      <div className="sp-panel sp-nav-panel">
        <Link to="home" className="sp-brand"><AnimatedLogo size={32} className="mark" /><span className="word font-display">cosmicx</span></Link>
        <nav className="sp-nav">
          {topNav.map(({ route, labelKey, icon: Icon }) => (
            <Link key={route} to={route} className={`sp-nav-item ${name === route || (route === "replay" && name === "replayYear") ? "active" : ""}`}>
              <Icon size={24} strokeWidth={name === route ? 2.5 : 2} /><span>{t(labelKey)}</span>
            </Link>
          ))}
        </nav>
      </div>

      <div className="sp-panel sp-lib-panel">
        <div className="sp-lib-head">
          <Link to="library" className={`sp-lib-title ${name === "library" ? "active" : ""}`}>
            <Library size={24} /><span>{tt("Koleksi Kamu", "Your Library")}</span>
          </Link>
          <button className="sp-icon-btn" onClick={startCreate} title={t("createPlaylist")} aria-label={t("createPlaylist")}><Plus size={20} /></button>
          <button className="sp-icon-btn" onClick={toggleSidebarCollapsed} title={tt("Tutup sidebar", "Collapse sidebar")} aria-label={tt("Tutup sidebar", "Collapse sidebar")}><PanelLeft size={19} /></button>
        </div>

        <div className="sp-chips" role="tablist">
          {chips.map(([key, label]) => (
            <button key={key} role="tab" aria-selected={filter === key} className={`sp-chip ${filter === key ? "active" : ""}`} onClick={() => setFilter((f) => (f === key ? "all" : key))}>{label}</button>
          ))}
        </div>

        <div className="sp-lib-tools">
          {searchOpen ? (
            <div className="sp-lib-search">
              <Search size={15} />
              <input
                ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={tt("Cari di koleksi", "Search in library")}
                onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); setSearchOpen(false); } }}
                onBlur={() => { if (!query) setSearchOpen(false); }}
              />
              {query && <button className="sp-icon-btn sm" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(""); searchRef.current?.focus(); }} aria-label={t("clear")}><X size={13} /></button>}
            </div>
          ) : (
            <button className="sp-icon-btn sm" onClick={() => setSearchOpen(true)} title={tt("Cari di koleksi", "Search in library")} aria-label={tt("Cari di koleksi", "Search in library")}><Search size={16} /></button>
          )}
          <button className="sp-sort" onClick={() => setSort((s) => (s === "default" ? "alpha" : "default"))} title={tt("Ubah urutan", "Change order")}>
            {sort === "alpha" ? "A–Z" : tt("Bawaan", "Default")}
          </button>
        </div>

        <div className="sp-lib-list cosmicx-scroll">
          {creating && (
            <div className="sp-lib-row sp-lib-create">
              <span className="sp-plcover sp-atp-plus" style={{ width: 48, height: 48, borderRadius: 6 }}><Plus size={22} /></span>
              <input
                ref={createRef} value={newName} maxLength={80}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t("newPlaylistName")}
                onKeyDown={(e) => { if (e.key === "Enter") submitCreate(); if (e.key === "Escape") { setNewName(""); setCreating(false); } }}
                onBlur={() => { if (newName.trim()) submitCreate(); else setCreating(false); }}
              />
            </div>
          )}

          {showCreateCard && (
            <div className="sp-empty-card">
              <div className="h">{tt("Buat playlist pertamamu", "Create your first playlist")}</div>
              <div className="p">{tt("Gampang kok, kita bantu.", "It's easy, we'll help you.")}</div>
              <button className="sp-pill-btn primary" onClick={authUser ? startCreate : login}>{authUser ? t("createPlaylist") : t("navLoginDiscord")}</button>
            </div>
          )}

          {visible.map((it) => (
            <Link key={it.key} to={it.to} params={it.params} className={`sp-lib-row ${it.active ? "active" : ""}`}>
              {renderCover(it, 48)}
              <span className="sp-lib-meta">
                <span className="t">{it.title}</span>
                <span className="s">{it.sub}</span>
              </span>
            </Link>
          ))}

          {noResults && <div className="sp-lib-empty">{query ? tt("Tidak ada hasil", "No results") : tt("Belum ada isinya", "Nothing here yet")}</div>}
        </div>

        <div className="sp-side-foot">
          {userChip}
          <div className="sp-foot-actions" ref={moreRef}>
            <Link to="settings" className="sp-icon-btn" title={t("navSettings")} aria-label={t("navSettings")}><SettingsIcon size={18} /></Link>
            <button className={`sp-icon-btn ${moreOpen ? "is-on" : ""}`} onClick={() => setMoreOpen((o) => !o)} aria-haspopup="menu" aria-expanded={moreOpen} title={tt("Lainnya", "More")} aria-label={tt("Lainnya", "More")}><MoreHorizontal size={18} /></button>
            {moreOpen && (
              <div className="sp-more-menu" role="menu">
                <Link to="donate" role="menuitem" className="sp-more-item" onClick={() => setMoreOpen(false)}><Heart size={16} /><span>{tt("Donasi", "Donate")}</span></Link>
                {settings.showSideAbout && <a href="/about" role="menuitem" className="sp-more-item" onClick={() => setMoreOpen(false)}><Info size={16} /><span>{tt("Tentang", "About")}</span></a>}
                {settings.showSideDiscord && <a href="https://discord.gg/" target="_blank" rel="noreferrer" role="menuitem" className="sp-more-item" onClick={() => setMoreOpen(false)}><Users size={16} /><span>Discord</span></a>}
                {settings.showSideGithub && <a href="https://github.com/" target="_blank" rel="noreferrer" role="menuitem" className="sp-more-item" onClick={() => setMoreOpen(false)}><Github size={16} /><span>GitHub</span></a>}
              </div>
            )}
          </div>
        </div>
      </div>

      <div
        className={`cosmicx-resize-handle right ${isDragging ? "active" : ""}`}
        onMouseDown={onDragStart}
        onTouchStart={onDragStart}
      >
        <span className="cosmicx-resize-grip"><GripVertical size={12} /></span>
      </div>
    </aside>
  );
}
export function GlassLayers() {
  return (
    <>
      <span className="lg-warp" aria-hidden="true" />
      <span className="lg-rim lg-rim-screen" aria-hidden="true" />
      <span className="lg-rim lg-rim-overlay" aria-hidden="true" />
    </>
  );
}

const LG_SURFACES = [
  [".cosmicx-tabbar", "lg-tabs"],
  [".cosmicx-mini-player", "lg-mini"],
  [".cosmicx-dock-search", "lg-search"],
];
const LG_DOCK_IDS = LG_SURFACES.map(([, id]) => id);
const LG_PLAYER_IDS = ["lg-player"];
const LiquidGlassDefs = React.memo(function LiquidGlassDefs({ ids = LG_DOCK_IDS }) {
  return (
    <svg width="0" height="0" style={{ position: "absolute", pointerEvents: "none" }} aria-hidden="true" focusable="false">
      <defs>
        {ids.map((id) => <LiquidFilter key={id} id={id} />)}
      </defs>
    </svg>
  );
});
export function MobileDock({ onExpandPlayer }) {
  const { name } = useRouter();
  const { t, settings } = useUI();
  const { currentTrack } = usePlayer();
  const hasTrack = !!currentTrack;
  const tabItems = NAV_ITEMS.filter(({ flag }) => settings?.[flag] !== false);

  return (
    <div className={`sp-dock ${hasTrack ? "has-track" : ""}`}>
      {hasTrack && <MiniPlayer onExpand={onExpandPlayer} />}
      <nav className="sp-tabbar" aria-label="Navigasi utama">
        {tabItems.map(({ route, labelKey, icon: Icon }) => {
          const active = name === route;
          return (
            <Link key={route} to={route} className={`sp-tab ${active ? "active" : ""}`} aria-label={t(labelKey)} aria-current={active ? "page" : undefined}>
              <Icon size={24} strokeWidth={active ? 2.5 : 1.8} />
              <span>{t(labelKey)}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export function TopBar({ isMobile }) {
  const { name, back } = useRouter();
  const { authUser, login, t } = useUI();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const el = document.getElementById("cosmicx-content-scroll");
    if (!el) return undefined;
    setScrolled(el.scrollTop > 4);
    const onScroll = () => setScrolled(el.scrollTop > 4);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [name]);
  const titleMap = { library: t("navLibrary"), roomLobby: t("navRooms"), room: t("navRooms"), liked: t("navLikedSongs"), settings: t("navSettings"), shorts: t("navShorts"), home: "" };

  if (isMobile) {
    const isRoot = name === "home" || name === "library" || name === "roomLobby" || name === "shorts";
    return (
      <div className={`sp-topbar ${scrolled ? "scrolled" : ""}`}>
        {isRoot ? (
          authUser ? (
            <Link to="settings" className="sp-topbar-avatar" aria-label={resolveDisplayName(authUser) || "Akun"}><Avatar user={authUser} /></Link>
          ) : (
            <AnimatedLogo size={30} />
          )
        ) : (
          <button className="sp-topbar-btn" onClick={back} aria-label={t("previous")}><ArrowLeft size={22} /></button>
        )}
        <span className="sp-topbar-title font-display">{titleMap[name] ?? ""}</span>
        <div className="cosmicx-topbar-spacer" />
        {authUser
          ? (name !== "settings" && <Link to="settings" className="sp-topbar-btn" aria-label={t("navSettings")} title={t("navSettings")}><SettingsIcon size={21} /></Link>)
          : <button className="sp-pill-btn primary" onClick={login}>{t("navLogin")}</button>}
      </div>
    );
  }

  return (
    <div className={`cosmicx-topbar ${scrolled ? "scrolled" : ""}`}>
      <div className="navbtns">
        <button className="cosmicx-navbtn" onClick={back} aria-label={t("previous")}><ChevronLeft size={16} /></button>
        <button className="cosmicx-navbtn" onClick={() => window.history.forward()} aria-label={t("next")}><ChevronRight size={16} /></button>
      </div>
      <div className="cosmicx-topbar-spacer" />
    </div>
  );
}

export function ViewLoading() {
  return <div className="cosmicx-empty" style={{ paddingTop: 90 }}><StarLoader size={56} /></div>;
}
export function ViewNotFound({ label }) {
  const { t } = useUI();
  return <div className="cosmicx-empty" style={{ paddingTop: 90 }}><StarMark size={40} color="var(--ink-faint)" /><div className="title">{label} {t("notFoundLabel")}</div></div>;
}

export const LYRICS_FONT_ORDER = ["sm", "md", "lg", "xl", "max"];
export const normLyricsFontSize = (v) => (LYRICS_FONT_ORDER.includes(v) ? v : "md");

const LYRICS_FONT_SIZES = {
  sm: "clamp(15px, 2.8vw, 19px)",
  md: "clamp(19px, 3.6vw, 26px)",
  lg: "clamp(23px, 4.4vw, 32px)",
  xl: "clamp(27px, 5.2vw, 40px)",
  max: "clamp(32px, 9vh, 96px)",
};

const AM_LYRICS_FONT_SIZES = {
  sm: { "--am-lyrics-compact-font-size": "22px", "--lyplus-font-size-base": "26px", "--am-lyrics-wide-font-size": "34px" },
  md: { "--am-lyrics-compact-font-size": "28px", "--lyplus-font-size-base": "34px", "--am-lyrics-wide-font-size": "48px" },
  lg: { "--am-lyrics-compact-font-size": "34px", "--lyplus-font-size-base": "42px", "--am-lyrics-wide-font-size": "58px" },
  xl: { "--am-lyrics-compact-font-size": "40px", "--lyplus-font-size-base": "52px", "--am-lyrics-wide-font-size": "72px" },
  max: { "--am-lyrics-compact-font-size": "max(36px, 5.5vh)", "--lyplus-font-size-base": "max(44px, 7.5vh)", "--am-lyrics-wide-font-size": "max(48px, 9vh)" },
};
const LYRICS_LITE_CSS = `
  .lyrics-line-container, .background-vocal-wrap { will-change: auto !important; }
  .lyrics-line:not(.far-line) { will-change: transform; }
  .lyrics-line { text-rendering: auto !important; }
  .lyrics-line, .lyrics-line.scroll-animate, .lyrics-line.scroll-exiting {
    transition: opacity 0.7s ease, transform 0.4s cubic-bezier(0.41, 0, 0.12, 0.99) var(--lyrics-line-delay, 0ms), filter 0.4s ease !important;
  }
  .lyrics-syllable span.char { backface-visibility: visible !important; }
  @keyframes grow-dynamic-lite {
    0% { transform: translate3d(0, 0, 0) scale3d(1, 1, 1); }
    30% { transform: translate3d(var(--char-offset-x, 0px), var(--translate-y-peak, -2px), 0) scale3d(var(--matrix-scale, 1.1), var(--matrix-scale, 1.1), 1); }
    100% { transform: translate3d(0, var(--char-rise-y, -1.12px), 0) scale3d(1, 1, 1); }
  }
`;

export function AppleLyricsPane({ track, currentTime, onSeek, highlightColor, fontSize, id, suppressBlur, hideChrome = false }) {
  const elRef = useRef(null);
  const lite = useMemo(() => isLyricsLite(), []);

  useEffect(() => {
    let tries = 0;
    let timer = null;
    let raf = null;
    const inject = () => {
      const el = elRef.current;
      if (!el || !el.shadowRoot) {
        if (tries++ < 12) timer = setTimeout(inject, 120);
        return;
      }
      if (el.shadowRoot.querySelector("style[data-perf-layer]")) return;
      const st = document.createElement("style");
      st.setAttribute("data-perf-layer", "");
      st.textContent = lite
        ? LYRICS_LITE_CSS
        : ".lyrics-line-container{ will-change: transform; } .lyrics-line{ will-change: filter; }";
      if (el.closest(".npx-lyrics-wrap")) {
        st.textContent += " .lyrics-line.active,.lyrics-line.pre-active,.lyrics-line.persist-highlight{ z-index: 3; filter: none !important; }";
      }
      el.shadowRoot.appendChild(st);
    };
    raf = requestAnimationFrame(() => { timer = setTimeout(inject, 0); });
    return () => { if (raf) cancelAnimationFrame(raf); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !track) return;
    let cancelled = false;
    let pollId = null;
    let startTimer = null;

    const applyMetadata = (forceRetrigger) => {
      if (cancelled) return;
      const cleanedTitle = cleanTrackTitleForLyrics(track.title, track.artist?.name);
      const durationMs = track.duration ? Math.round(track.duration * 1000) : undefined;
      const query = [cleanedTitle, track.artist?.name].filter(Boolean).join(" ");
      if (forceRetrigger) {
        el.songTitle = `${cleanedTitle}\u200b`;
      }
      el.songTitle = cleanedTitle;
      el.songArtist = track.artist?.name || "";
      el.songDurationMs = durationMs;
      el.query = query;
      el.autoScroll = true;
      el.interpolate = true;
    };

    const watchForFailureAndRetryOnce = () => {
      let attempts = 0;
      const maxAttempts = Math.ceil(9000 / 500);
      pollId = setInterval(() => {
        attempts++;
        if (cancelled) { clearInterval(pollId); return; }
        if (el.isLoading === false) {
          clearInterval(pollId);
          if (!el.lyricsSource && !el.ttml) {
            applyMetadata(true);
          }
          return;
        }
        if (attempts >= maxAttempts) clearInterval(pollId);
      }, 500);
    };

    const start = () => {
      if (cancelled) return;
      applyMetadata(false);
      watchForFailureAndRetryOnce();
    };

    if (typeof customElements !== "undefined" && customElements.get("am-lyrics")) {
      startTimer = setTimeout(start, 0);
    } else if (typeof customElements !== "undefined") {
      customElements.whenDefined("am-lyrics").then(() => { if (!cancelled) startTimer = setTimeout(start, 0); });
    } else {
      startTimer = setTimeout(start, 0);
    }

    let hideDlTimer = null;
    let hideDlTries = 0;
    const injectHideDownload = () => {
      const el = elRef.current;
      if (!el || !el.shadowRoot) {
        if (hideDlTries++ < 12) hideDlTimer = setTimeout(injectHideDownload, 150);
        return;
      }
      if (el.shadowRoot.querySelector("style[data-hide-download]")) return;
      const st = document.createElement("style");
      st.setAttribute("data-hide-download", "");
      st.textContent = '.download-button[title="Download Lyrics"]{display:none!important}' + (hideChrome ? '.lyrics-header,.lyrics-footer{display:none!important}.lyrics-container{padding-top:0!important}' : '');
      el.shadowRoot.appendChild(st);
    };
    hideDlTimer = setTimeout(injectHideDownload, 60);

    return () => { cancelled = true; clearTimeout(startTimer); if (pollId) clearInterval(pollId); clearTimeout(hideDlTimer); };
  }, [track?.id]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const next = Math.max(0, Math.round((currentTime || 0) * 1000));
    if (el.currentTime === next) return;
    el.currentTime = next;
  }, [currentTime]);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !highlightColor) return;
    el.highlightColor = highlightColor;
  }, [highlightColor]);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    const handler = (e) => onSeek?.((e.detail?.timestamp || 0) / 1000);
    el.addEventListener("line-click", handler);
    return () => el.removeEventListener("line-click", handler);
  }, [onSeek]);

  const style = useMemo(() => {
    const base = AM_LYRICS_FONT_SIZES[normLyricsFontSize(fontSize)];
    if (!suppressBlur) return base;
    return { ...base, "--lyplus-blur-amount": "0em", "--lyplus-blur-amount-near": "0em", "--lyplus-blur-step": "0em" };
  }, [fontSize, suppressBlur]);

  return (
    <am-lyrics
      ref={elRef}
      class="cosmicx-am-lyrics"
      id={id || undefined}
      style={style}
      data-lite={lite ? "" : undefined}
    />
  );
}

export function LyricsPrefetch() {
  const { upNext } = usePlayer();
  const nextTrack = upNext?.[0] || null;
  const elRef = useRef(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el || !nextTrack) return;
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      el.songTitle = cleanTrackTitleForLyrics(nextTrack.title, nextTrack.artist?.name);
      el.songArtist = nextTrack.artist?.name || "";
      el.songDurationMs = nextTrack.duration ? Math.round(nextTrack.duration * 1000) : undefined;
      el.query = [el.songTitle, el.songArtist].filter(Boolean).join(" ");
      el.autoScroll = false;
      el.interpolate = false;
    };
    if (typeof customElements !== "undefined" && customElements.get("am-lyrics")) {
      apply();
    } else if (typeof customElements !== "undefined") {
      customElements.whenDefined("am-lyrics").then(apply);
    } else {
      apply();
    }
    return () => { cancelled = true; };
  }, [nextTrack?.id]);

  if (!nextTrack) return null;
  return (
    <am-lyrics
      ref={elRef}
      aria-hidden="true"
      style={{ position: "fixed", width: 0, height: 0, overflow: "hidden", opacity: 0, pointerEvents: "none", left: -9999 }}
    />
  );
}

function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = String(text || "").split(" ");
  let line = "";
  let lines = [];
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const startY = y - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((l, i) => ctx.fillText(l, x, startY + i * lineHeight));
}

function SidebarQueuePanel() {
  const [subTab, setSubTab] = useState("queue");
  const { currentTrack, upNext, history, selectQueuePosition, clearUpNext } = usePlayer();
  const { t } = useUI();
  const recent = history.slice().reverse();
  return (
    <>
      <div className="cosmicx-sq-subtabs">
        <button className={subTab === "queue" ? "active" : ""} onClick={() => setSubTab("queue")}>{t("tabQueue")}</button>
        <button className={subTab === "recent" ? "active" : ""} onClick={() => setSubTab("recent")}>{t("recentlyPlayedLabel")}</button>
      </div>
      {subTab === "queue" ? (
        <>
          <div className="cosmicx-drawer-sub eyebrow">{t("nowPlaying")}</div>
          {currentTrack ? <QueueNowPlayingRow track={currentTrack} /> : <div className="cosmicx-queue-empty-hint">{t("nothingPlaying")}</div>}
          <div className="cosmicx-drawer-sub eyebrow cosmicx-queue-upnext-head">
            <span>{t("upNextLabel")}</span>
            {upNext.length > 0 && <button className="cosmicx-queue-clear" onClick={clearUpNext}><Trash2 size={12} /> {t("clearQueue")}</button>}
          </div>
          {upNext.length > 0 ? <QueueUpNextList items={upNext} /> : <div className="cosmicx-queue-empty-hint">{t("queueUpNextEmpty")}</div>}
        </>
      ) : (
        <>
          <div className="cosmicx-drawer-sub eyebrow">{t("recentlyPlayedLabel")}</div>
          {recent.length > 0 ? (
            recent.map((tr, i) => (
              <QueueHistoryRow key={`h-${tr.id}-${i}`} track={tr} onSelect={() => selectQueuePosition(history.length - 1 - i)} />
            ))
          ) : (
            <div className="cosmicx-queue-empty-hint">{t("noRecentlyPlayed")}</div>
          )}
        </>
      )}
    </>
  );
}

const SIDE_LYRICS_STEP = { sm: "sm", md: "sm", lg: "md", xl: "lg", max: "xl" };
const SIDE_LYRICS_ID = "cosmicx-am-lyrics-sidebar";

function SidebarLyricsPanel() {
  const { currentTrack, seekTo } = usePlayer();
  const { settings, t } = useUI();
  const currentTime = usePlayerTime();
  const [unsynced, setUnsynced] = useState(false);
  const trackKey = currentTrack?.id;
  const fontSize = SIDE_LYRICS_STEP[normLyricsFontSize(settings.lyricsFontSize)] || "sm";
  const resolvedTheme = (typeof document !== "undefined" && document.documentElement?.dataset?.theme) || "black";
  const isLight = ["white", "latte", "salmon", "premium"].includes(resolvedTheme);
  const highlightColor = isLight ? "#141414" : "#f5f5f5";

  useEffect(() => {
    let observer;
    let retryTimer;
    let tries = 0;
    const attach = () => {
      const el = document.getElementById(SIDE_LYRICS_ID);
      const container = el?.lyricsContainer;
      if (!container) {
        if (tries++ < 25) retryTimer = setTimeout(attach, 200);
        return;
      }
      const sync = () => setUnsynced(container.classList.contains("user-scrolling"));
      sync();
      observer = new MutationObserver(sync);
      observer.observe(container, { attributes: true, attributeFilter: ["class"] });
    };
    attach();
    return () => { clearTimeout(retryTimer); observer?.disconnect(); };
  }, [trackKey]);

  const resumeSync = () => {
    const el = document.getElementById(SIDE_LYRICS_ID);
    if (el && typeof el.resumeAutoScroll === "function") el.resumeAutoScroll();
    setUnsynced(false);
  };

  if (!currentTrack) {
    return <div className="cosmicx-empty"><StarMark size={34} color="var(--ink-faint)" /><div className="title">{t("nothingPlaying")}</div></div>;
  }

  return (
    <div className="cosmicx-sidelyrics">
      <div className="cosmicx-sidelyrics-head">
        <MarqueeText
          as="div"
          className="t"
          text={currentTrack.title}
          prefix={currentTrack.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
          always
        />
        <MarqueeText as="div" className="a" text={currentTrack.artist?.name || ""} always />
      </div>
      <div className="cosmicx-sidelyrics-body">
        <AppleLyricsPane
          id={SIDE_LYRICS_ID}
          track={currentTrack}
          currentTime={currentTime}
          onSeek={seekTo}
          highlightColor={highlightColor}
          fontSize={fontSize}
        />
        {unsynced && (
          <button type="button" className="cosmicx-lyr2-pill" onClick={resumeSync}>
            {t("syncLyrics")}
          </button>
        )}
      </div>
    </div>
  );
}

function useIsMobile(breakpoint = 860) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(`(max-width:${breakpoint}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width:${breakpoint}px)`);
    const onChange = (e) => setM(e.matches);
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
    return () => (mq.removeEventListener ? mq.removeEventListener("change", onChange) : mq.removeListener(onChange));
  }, [breakpoint]);
  return m;
}

export function LyricsOverlay() {
  const { lyricsOpen, closeLyrics, pushToast, t, openMobileQueue, openContextMenu, settings, updateSettings } = useUI();
  const {
    currentTrack, seekTo, isPreviewClip, liked, toggleLike, upNext, duration, loadingAudio,
  } = usePlayer();
  const currentTime = usePlayerTime();
  const reduceMotion = !!settings.reducedMotion || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const fontSize = normLyricsFontSize(settings.lyricsFontSize);
  const [shareOpen, setShareOpen] = useState(false);
  const [singMode, setSingMode] = useState(false);
  const [lyricsUnsynced, setLyricsUnsynced] = useState(false);
  const resolvedTheme = (typeof document !== "undefined" && document.documentElement?.dataset?.theme) || "black";
  const isLightResolved = ["white", "latte", "salmon", "premium"].includes(resolvedTheme);
  const trackKey = currentTrack?.id;
  const isLiked = currentTrack && liked.has(String(currentTrack.videoId || currentTrack.id));
  const nextTrack = upNext?.[0];
  const isMobile = useIsMobile();

  useEffect(() => {
    if (!lyricsOpen || isMobile) return;
    const scrollEl = document.getElementById("cosmicx-content-scroll");
    const prevOverflow = scrollEl ? scrollEl.style.overflow : "";
    if (scrollEl) scrollEl.style.overflow = "hidden";

    const ALLOWED_SCROLL_SELECTOR = ".cosmicx-lyrics-body, .cosmicx-lyrics-plain, .cosmicx-lyrics-side, .cosmicx-am-lyrics";
    const onTouchMove = (e) => {
      if (e.target.closest(ALLOWED_SCROLL_SELECTOR)) return;
      e.preventDefault();
    };
    document.addEventListener("touchmove", onTouchMove, { passive: false });

    return () => {
      if (scrollEl) scrollEl.style.overflow = prevOverflow;
      document.removeEventListener("touchmove", onTouchMove);
    };
  }, [lyricsOpen, isMobile]);

  const scrollToActiveLyric = () => {
    const el = document.getElementById("cosmicx-am-lyrics-desktop");
    if (!el) return;
    if (typeof el.resumeAutoScroll === "function") {
      el.resumeAutoScroll();
    }
    setLyricsUnsynced(false);
  };

  useEffect(() => {
    if (!lyricsOpen) return undefined;
    let observer;
    let retryTimer;
    let tries = 0;

    const attach = () => {
      const el = document.getElementById("cosmicx-am-lyrics-desktop");
      const container = el?.lyricsContainer;
      if (!container) {
        if (tries++ < 25) retryTimer = setTimeout(attach, 200);
        return;
      }
      const sync = () => setLyricsUnsynced(container.classList.contains("user-scrolling"));
      sync();
      observer = new MutationObserver(sync);
      observer.observe(container, { attributes: true, attributeFilter: ["class"] });
    };
    attach();

    return () => {
      clearTimeout(retryTimer);
      observer?.disconnect();
    };
  }, [lyricsOpen, trackKey]);

  const activeLineText = currentTrack?.title || "";

  const handleSaveImage = useCallback(() => {
    if (!currentTrack) return;
    const line = activeLineText || currentTrack.title;
    const canvas = document.createElement("canvas");
    canvas.width = 800; canvas.height = 800;
    const ctx = canvas.getContext("2d");
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, "#1A1A1A");
    grad.addColorStop(1, "#000000");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#F2F2F2";
    ctx.font = '700 42px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = "center";
    wrapCanvasText(ctx, line, canvas.width / 2, 380, 680, 54);
    ctx.fillStyle = "#8A8A8A";
    ctx.font = '500 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, "Helvetica Neue", Arial, sans-serif';
    ctx.fillText(`${currentTrack.artist?.name || ""} \u00b7 ${currentTrack.title || ""}`, canvas.width / 2, canvas.height - 80);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `lirik-${(currentTrack.title || "lagu").replace(/\s+/g, "-").toLowerCase()}.png`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(t("toastLyricsImageSaved"));
    });
  }, [currentTrack, activeLineText, pushToast, t]);

  const { registerFill, registerThumb, getRatio, onSeekRatio, currentTime: scrubTime, duration: scrubDuration } = useScrubberBinding();
  const playFailed = !!useActivePlaybackError();
  const cycleFontSize = () => updateSettings({ lyricsFontSize: LYRICS_FONT_ORDER[(LYRICS_FONT_ORDER.indexOf(fontSize) + 1) % LYRICS_FONT_ORDER.length] });
  const highlightColor = isMobile || !isLightResolved ? "#f5f5f5" : "#141414";
  const lyricsMenuItems = useTrackMenuItems(currentTrack || {});
  const handleLyricsMore = (e) => { if (!currentTrack) return; openContextMenu(e.clientX, e.clientY, lyricsMenuItems); };

  if (!lyricsOpen) return null;

  if (isMobile) return null;

  return (
    <div className={`cosmicx-lyrics-overlay ${lyricsOpen ? "open" : ""}`}>
      {currentTrack?.cover && (
        <div className="cosmicx-lyrics-backdrop" style={{ backgroundImage: `url(${currentTrack.cover})` }} />
      )}
      <div className="cosmicx-lyrics-scrim" />

      <div className="cosmicx-lyrics-float">
        <button className="cosmicx-lyrics-fbtn primary" onClick={closeLyrics} aria-label={t("close")}><X size={19} /></button>
        <button className="cosmicx-lyrics-fbtn cosmicx-lyrics-fbtn-dup" onClick={() => setShareOpen((v) => !v)} disabled={!currentTrack} aria-label={t("share")}>
          <Share2 size={16} />
        </button>
        <button className="cosmicx-lyrics-fbtn cosmicx-fontsize-btn" onClick={cycleFontSize} disabled={!currentTrack} aria-label={t("fontSize")} title={`${t("fontSize")}: ${fontSize.toUpperCase()}`}>
          <Type size={16} />
          <span className="cosmicx-fontsize-tag">{fontSize}</span>
        </button>
      </div>

      {currentTrack && (
        <div className="cosmicx-lyrics-main">
          <div className="cosmicx-lyrics-side">
            <div className="cosmicx-lyrics-track">
              <div className="cover">
                <AnimatedCover
                  src={currentTrack.cover} seed={currentTrack.id + currentTrack.title} size={320} radius={6}
                  style={{ width: "100%", height: "100%" }}
                  song={currentTrack.title} artist={currentTrack.artist?.name}
                  animated={!!settings.animatedArtwork} reduceMotion={reduceMotion}
                  still
                />
              </div>
              <div className="row">
                <div className="meta">
                  <MarqueeText
                    as="div" className="t" text={currentTrack.title}
                    prefix={currentTrack.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
                    suffix={isPreviewClip ? <span className="badge">{t("preview30")}</span> : null}
                  />
                  <div className="a">{currentTrack.artist?.name}</div>
                </div>
                <div className="cosmicx-lyrics-actions">
                  <button className={`cosmicx-icon-btn ${isLiked ? "active" : ""}`} onClick={() => currentTrack && toggleLike(currentTrack)} aria-label={t("like")}>
                    <Star size={17} fill={isLiked ? "currentColor" : "none"} />
                  </button>
                  <button className="cosmicx-icon-btn" onClick={handleLyricsMore} aria-label={t("more")}><MoreHorizontal size={17} /></button>
                </div>
              </div>
            </div>

            <div className="cosmicx-lyrics-side-scroll">
              {shareOpen && (
                <div className="cosmicx-lyrics-share">
                  <div className="cover-mini">
                    <SmartCover src={currentTrack.cover} seed={currentTrack.id + currentTrack.title} size={72} radius={8} style={{ width: "100%", height: "100%" }} />
                  </div>
                  <div className="line">{activeLineText || "\u266a"}</div>
                  <div className="sub">{currentTrack.artist?.name} &middot; {currentTrack.title}</div>
                  <button onClick={handleSaveImage}>{t("saveAsImage")}</button>
                </div>
              )}

              {nextTrack && (
                <div className="cosmicx-lyrics-next">
                  <span className="label">{t("upNextLabel")}</span>
                  <span className="name">{nextTrack.title} &middot; {nextTrack.artist?.name}</span>
                </div>
              )}

              <div className={`cosmicx-lyrics-scrubwrap ${singMode ? "is-singing" : ""}`}>
                <button
                  type="button"
                  className={`cosmicx-sing-btn ${singMode ? "active" : ""}`}
                  onClick={() => setSingMode((v) => !v)}
                  aria-pressed={singMode}
                  aria-label={t("singToggle", "Sing")}
                  title={t("singToggle", "Sing")}
                >
                  <Mic size={14} />
                  <span>{t("singLabel", "Sing")}</span>
                </button>
                <div className="cosmicx-lyrics-scrubber-row">
                  <span className="cosmicx-time font-mono">{loadingAudio || playFailed ? "\u2013\u2013" : formatTime(scrubTime)}</span>
                  <Scrubber getRatio={getRatio} onSeekRatio={onSeekRatio} registerFill={registerFill} registerThumb={registerThumb} loading={loadingAudio} />
                  <span className="cosmicx-time right font-mono">{loadingAudio || playFailed ? "\u2013\u2013" : formatTime(scrubDuration)}</span>
                </div>
              </div>

              <TransportButtons big />

              <VolumeControl />

              <MobileNowPlayingIconRow lyricsActive onToggleLyrics={closeLyrics} lyricsDisabled={false} onOpenQueue={openMobileQueue} />
            </div>
          </div>

          <div className="cosmicx-lyrics-body-wrap" style={{ "--lyrics-fs": LYRICS_FONT_SIZES[fontSize] }}>
            <AppleLyricsPane
              id="cosmicx-am-lyrics-desktop"
              track={currentTrack}
              currentTime={currentTime}
              onSeek={seekTo}
              highlightColor={highlightColor}
              fontSize={fontSize}
            />
            {lyricsUnsynced && (
              <button type="button" className="cosmicx-lyr2-pill" onClick={scrollToActiveLyric}>
                {t("syncLyrics")}
              </button>
            )}
          </div>
        </div>
      )}

      {!currentTrack && (
        <div className="cosmicx-empty" style={{ position: "relative", zIndex: 1 }}><StarMark size={34} color="var(--ink-faint)" /><div className="title">{t("nothingPlaying")}</div></div>
      )}
    </div>
  );
}

export { AiAssistantWidget } from "./AiAssistant.jsx";

export function MusicVideoView({ video, onClose, onAudioPlay }) {
  const { t } = useUI();
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const controlsTimer = useRef(null);
  const playingRef = useRef(false);

  const [src, setSrc] = useState(null);
  const [streamType, setStreamType] = useState("mp4");
  const [status, setStatus] = useState("idle");
  const [errorMsg, setErrorMsg] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsHidden, setControlsHidden] = useState(false);

  const vId = video?.videoId || video?.id || null;

  const markPlaying = useCallback((v) => {
    playingRef.current = v;
    setPlaying(v);
  }, []);

  const pokeControls = useCallback(() => {
    setControlsHidden(false);
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    controlsTimer.current = setTimeout(() => {
      if (playingRef.current) setControlsHidden(true);
    }, 2600);
  }, []);
  useEffect(() => {
    if (!video) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        if (document.fullscreenElement) {
          const p = document.exitFullscreen?.();
          if (p && typeof p.catch === "function") p.catch(() => {});
          return;
        }
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("cosmicx-video-open");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("cosmicx-video-open");
    };
  }, [video, onClose]);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);
  useEffect(() => () => {
    if (controlsTimer.current) clearTimeout(controlsTimer.current);
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
    if (videoRef.current) { videoRef.current.pause(); videoRef.current.removeAttribute("src"); }
  }, []);
  const reload = useCallback(() => {
    setStatus("loading");
    setErrorMsg(null);
    setSrc(null);
    setStreamType("mp4");
    if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
    if (videoRef.current) { videoRef.current.pause(); videoRef.current.removeAttribute("src"); videoRef.current.load(); }
    Api.musicVideoStream(vId)
      .then(({ url, type }) => { setSrc(url); setStreamType(type); setStatus("ready"); })
      .catch(() => { setStatus("error"); setErrorMsg(t("videoUnavailable")); });
  }, [vId, t]);

  useEffect(() => {
    if (!video) return undefined;
    if (!vId) {
      setStatus("error");
      setErrorMsg(t("videoUnavailable"));
      return undefined;
    }
    reload();
    return undefined;
  }, [video, vId, reload]);
  useEffect(() => {
    const video = videoRef.current;
    if (status !== "ready" || !src || !video) return undefined;

    let cancelled = false;
    const tryPlay = () => {
      const p = video.play();
      if (p && typeof p.then === "function") {
        p.then(() => { if (!cancelled) markPlaying(true); }).catch(() => { if (!cancelled) markPlaying(false); });
      } else if (!cancelled) {
        markPlaying(!video.paused);
      }
    };

    if (streamType === "hls") {
      let hls = null;
      import("hls.js")
        .then((mod) => {
          if (cancelled) return;
          const HlsClass = mod.default || mod;
          if (!HlsClass.isSupported()) {
            setStatus("error");
            setErrorMsg(t("videoUnavailable"));
            return;
          }
          hls = new HlsClass({ enableWorker: true, lowLatencyMode: false, backBufferLength: 60 });
          hlsRef.current = hls;
          hls.loadSource(src);
          hls.attachMedia(video);
          hls.on(HlsClass.Events.MANIFEST_PARSED, () => { if (!cancelled) tryPlay(); });
          hls.on(HlsClass.Events.ERROR, (_e, data) => {
            if (!data?.fatal || cancelled) return;
            console.error("[cosmicx-mv] hls.js fatal:", data.details);
            setStatus("error");
            setErrorMsg(t("videoUnavailable"));
          });
        })
        .catch(() => {
          if (!cancelled) { setStatus("error"); setErrorMsg(t("videoUnavailable")); }
        });
      return () => {
        cancelled = true;
        if (hls) { hls.destroy(); hlsRef.current = null; }
      };
    }

    video.src = src;
    tryPlay();
    return () => { cancelled = true; };
  }, [status, src, streamType, t, markPlaying]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || v.readyState === 0) return;
    if (v.paused) v.play().then(() => markPlaying(true)).catch(() => {});
    else v.pause();
  };
  const onSeek = (e) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration)) return;
    const next = Math.min(Math.max(Number(e.target.value) || 0, 0), v.duration);
    v.currentTime = next;
    setCurrentTime(next);
  };
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      const p = document.exitFullscreen?.();
      if (p && typeof p.catch === "function") p.catch(() => {});
    } else {
      const el = stageRef.current;
      if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
    }
  };

  if (!video) return null;
  const artistName = video.artist?.name || video.artists?.[0]?.name || "";
  const year = video.year || (video.releaseDate ? String(video.releaseDate).slice(0, 4) : null);
  const meta = [video.views, year, video.duration ? formatDuration(video.duration) : null]
    .filter(Boolean)
    .join(" \u00b7 ");
  const poster = video.cover || video.thumbnail || null;

  return (
    <div className="cosmicx-mv-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={video.title || t("musicVideos")}>
      <div className="cosmicx-mv-card" onClick={(e) => e.stopPropagation()}>
        <div className="cosmicx-mv-top">
          <span className="cosmicx-mv-badge"><Film size={15} /> {t("musicVideos")}</span>
          <button className="cosmicx-mv-close" onClick={onClose} aria-label={t("close")}><X size={22} /></button>
        </div>
        <div className="cosmicx-mv-stage" ref={stageRef} onMouseMove={pokeControls} onTouchStart={pokeControls}>
          {vId ? (
            <>
              <video
                ref={videoRef}
                className="cosmicx-mv-video"
                poster={poster || undefined}
                playsInline
                preload="auto"
                onClick={(e) => { e.stopPropagation(); togglePlay(); }}
                onPlay={() => { markPlaying(true); pokeControls(); }}
                onPause={() => { markPlaying(false); setControlsHidden(false); }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
                onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
                onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
                onEnded={() => markPlaying(false)}
              />
              {status === "loading" && (
                <div className="cosmicx-mv-loading">
                  <StarLoader size={52} color="#fff" />
                  <span>{t("loadingVideo")}</span>
                </div>
              )}
              {status === "error" && (
                <div className="cosmicx-mv-error">
                  {poster ? <img src={poster} alt="" /> : null}
                  <span className="cosmicx-mv-error-msg">{errorMsg || t("videoUnavailable")}</span>
                  <div className="cosmicx-mv-error-acts">
                    <button type="button" className="cosmicx-mv-retry" onClick={reload}>
                      <RefreshCw size={14} /> {t("retry")}
                    </button>
                    {onAudioPlay ? (
                      <button type="button" className="cosmicx-mv-audio-inline" onClick={onAudioPlay}>
                        <Music2 size={14} /> {t("playAudio")}
                      </button>
                    ) : null}
                  </div>
                </div>
              )}
              {status === "ready" && !playing && (
                <button type="button" className="cosmicx-mv-big-play" onClick={togglePlay} aria-label={t("play")}>
                  <Play size={34} fill="currentColor" style={{ marginLeft: 4 }} />
                </button>
              )}
              {status === "ready" && (
                <div className={`cosmicx-mv-controls${controlsHidden ? " is-hidden" : ""}`} onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="cosmicx-mv-cbtn" onClick={togglePlay} aria-label={playing ? t("pause") : t("play")}>
                    {playing ? <Pause size={18} /> : <Play size={18} fill="currentColor" />}
                  </button>
                  <span className="cosmicx-mv-time">{formatTime(currentTime)} <em>/</em> {formatTime(duration)}</span>
                  <input
                    className="cosmicx-mv-seek"
                    type="range"
                    min={0}
                    max={duration > 0 ? Math.floor(duration * 10) / 10 : 0}
                    step={0.1}
                    value={Math.min(currentTime, duration || 0)}
                    onChange={onSeek}
                    disabled={!duration}
                    aria-label={t("play")}
                  />
                  <button type="button" className="cosmicx-mv-cbtn" onClick={toggleMute} aria-label={muted ? t("unmute") : t("mute")}>
                    {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                  </button>
                  <button type="button" className="cosmicx-mv-cbtn" onClick={toggleFullscreen} aria-label={fullscreen ? t("exitFullscreen") : t("fullscreen")}>
                    {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="cosmicx-mv-na">
              {poster ? <img src={poster} alt="" /> : null}
              <span>{t("videoUnavailable")}</span>
            </div>
          )}
        </div>
        <div className="cosmicx-mv-info">
          <div className="cosmicx-mv-titles">
            <div className="cosmicx-mv-title">{video.title || t("unknownTitle")}</div>
            {artistName ? <div className="cosmicx-mv-artist">{artistName}</div> : null}
            {meta ? <div className="cosmicx-mv-meta">{meta}</div> : null}
          </div>
          <div className="cosmicx-mv-acts">
            {onAudioPlay ? (
              <button type="button" className="cosmicx-mv-audio-btn" onClick={onAudioPlay}>
                <Music2 size={16} /> {t("playAudio")}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}