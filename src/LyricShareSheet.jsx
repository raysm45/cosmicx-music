// src/LyricShareSheet.jsx
// Language: JavaScript (React) / Customizable Lyrics Card (static PNG) & 3D Floating Poster (PNG/Live Video/Live GIF + center-subject depth layering).

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  X, Sparkles, Image as ImageIcon, Type, Palette, Download, Share2,
  Play, Pause, Upload, Layers, Film, FileImage, AlignLeft, AlignCenter,
  Check, RotateCcw, User,
} from "lucide-react";
import { getPlaybackTime, usePlayer, useUI } from "./context.jsx";
import {
  ACCENT_SWATCHES, ASPECT_RATIOS, BG_PRESETS,
  buildCenterSubjectCanvas,
  exportLiveGif, exportLiveVideo, exportStaticPng,
  extractSafePalette, loadSafeCanvasImage, pickSupportedVideoMime,
  renderShareFrame, resolveTrackLyrics, shareBlobFile, triggerBlobDownload,
} from "./lib/lyricShareRenderer.js";
import "./styles/lyric-share.css";

const OPEN_EVENT = "cosmicx:open-lyric-share";

export function openLyricShare(track, opts = {}) {
  if (typeof window === "undefined" || !track) return;
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { track, opts } }));
}

function buildPosterSlotsFromPool(mainTrack, pool, likedSet) {
  const unique = [];
  const seen = new Set();
  const push = (tr) => {
    if (!tr || !tr.title) return;
    const key = `${tr.id || ""}|${tr.title}|${tr.artist?.name || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    unique.push({
      id: tr.id || tr.videoId || key,
      title: tr.title,
      artistName: tr.artist?.name || "",
      cover: tr.cover || tr.thumbnail || mainTrack?.cover || "",
      duration: Number(tr.duration) || 215,
      progress: 0.24 + (unique.length * 0.17) % 0.62,
      liked: likedSet ? likedSet.has(String(tr.videoId || tr.id)) : false,
    });
  };

  push(mainTrack);
  (pool || []).forEach(push);

  const slots = [];
  for (let i = 0; i < 4; i++) {
    const pick = unique[i % Math.max(1, unique.length)] || {
      id: `slot-${i}`,
      title: mainTrack?.title || "Cosmicx",
      artistName: mainTrack?.artist?.name || "",
      cover: mainTrack?.cover || "",
      duration: Number(mainTrack?.duration) || 215,
      progress: 0.28 + i * 0.16,
      liked: false,
    };
    slots.push({ ...pick, progress: pick.progress ?? (0.25 + i * 0.16) });
  }
  return slots;
}

export function LyricShareHost() {
  const { currentTrack, upNext, history, suggestedQueue, liked } = usePlayer();
  const { settings, pushToast } = useUI();
  const en = settings.language === "en";
  const tx = useCallback((idText, enText) => (en ? enText : idText), [en]);

  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;

  const [session, setSession] = useState(null);
  const [shown, setShown] = useState(false);
  const closeTimer = useRef(0);

  const close = useCallback(() => {
    setShown(false);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setSession(null), 240);
  }, []);

  // Unmount-only timer cleanup (never tied to playback ticks so closing always finishes cleanly)
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useEffect(() => {
    const onOpen = (e) => {
      const tr = e.detail?.track || currentTrackRef.current;
      if (!tr) return;
      clearTimeout(closeTimer.current);
      setSession({
        track: tr,
        opts: e.detail?.opts || {},
        openedAtTime: getPlaybackTime() || 0,
        key: `${tr.id || tr.title}-${Date.now()}`,
      });
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!session) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [session, close]);

  if (!session || typeof document === "undefined") return null;

  return createPortal(
    <LyricShareStudio
      key={session.key}
      track={session.track}
      opts={session.opts}
      openedAtTime={session.openedAtTime}
      shown={shown}
      onClose={close}
      upNext={upNext}
      history={history}
      suggestedQueue={suggestedQueue}
      liked={liked}
      pushToast={pushToast}
      tx={tx}
    />,
    document.body,
  );
}

function LyricShareStudio({
  track, opts, openedAtTime, shown, onClose,
  upNext, history, suggestedQueue, liked, pushToast, tx,
}) {
  const poolTracks = useMemo(() => {
    const raw = [track, ...(upNext || []), ...(history || []).slice().reverse(), ...(suggestedQueue || [])];
    const map = new Map();
    for (const item of raw) {
      if (!item || !item.title) continue;
      const k = `${item.id || ""}|${item.title}|${item.artist?.name || ""}`;
      if (!map.has(k)) map.set(k, item);
    }
    return Array.from(map.values());
  }, [track, upNext, history, suggestedQueue]);

  const initialDuration = Math.max(30, Number(track?.duration) || 215);
  const initialProg = Math.max(0.08, Math.min(0.92, (openedAtTime || 0) / initialDuration || 0.32));

  const [tab, setTab] = useState("lyrics");
  const [saveFmt, setSaveFmt] = useState("photo"); // "photo" | "video" | "gif" (live formats only in poster mode)
  const [motionPreview, setMotionPreview] = useState(true);
  const [canvasTool, setCanvasTool] = useState("pan"); // "pan" | "front" | "back"
  const [maskRev, setMaskRev] = useState(0);
  const [busyExport, setBusyExport] = useState(false);
  const [exportPct, setExportPct] = useState(0);

  const [lines, setLines] = useState([]);
  const [loadingLyrics, setLoadingLyrics] = useState(true);
  const [selectedIds, setSelectedIds] = useState([]);
  const [coverSwatches, setCoverSwatches] = useState([]);

  const [design, setDesign] = useState(() => ({
    mode: opts.initialMode === "poster" ? "poster" : "lyrics",
    aspect: "9:16",
    trackTitle: track?.title || "Untitled",
    artistName: track?.artist?.name || "",
    coverUrl: track?.cover || track?.thumbnail || "",
    duration: initialDuration,
    progress: initialProg,
    liked: liked ? liked.has(String(track?.videoId || track?.id)) : false,
    lyricText: opts.initialLine || track?.title || "",
    bgType: opts.initialMode === "poster" ? "mesh" : "cover",
    bgPresetId: "obsidian",
    bgSolidColor: "#11131a",
    bgBlur: opts.initialMode === "poster" ? 0 : 40,
    bgDim: opts.initialMode === "poster" ? 18 : 34,
    photoUrl: "",
    photoZoom: 1,
    photoPanX: 0,
    photoPanY: 0,
    cardTheme: "glass-dark",
    fontStyle: "sans",
    fontSize: 46,
    textAlign: "left",
    accentColor: "#ffffff",
    showCover: true,
    showTimestamp: true,
    showSparkles: true,
    showWatermark: true,
    animMotion: "float", // "float" | "sway" | "pulse" | "still"
    posterLayout: "collage4",
    posterTilt: 100,
    posterScale: 100,
    posterSpread: 100,
    posterShowLyric: false,
    posterSubjectFront: true,
    subjectSensitivity: 50,
    posterCards: buildPosterSlotsFromPool(track, [...(upNext || []), ...(history || []).slice().reverse()], liked),
  }));

  const isPoster = design.mode === "poster";

  // Keep save format strictly static photo when in Lyrics Card mode
  useEffect(() => {
    if (!isPoster && saveFmt !== "photo") setSaveFmt("photo");
    if (!isPoster && canvasTool !== "pan") setCanvasTool("pan");
  }, [isPoster, saveFmt, canvasTool]);

  const photoBlobRef = useRef("");
  const customMaskRef = useRef(null);
  useEffect(() => () => {
    if (photoBlobRef.current) URL.revokeObjectURL(photoBlobRef.current);
  }, []);

  // Load lyrics + cover swatches on mount
  useEffect(() => {
    let alive = true;
    setLoadingLyrics(true);
    resolveTrackLyrics(track).then((found) => {
      if (!alive) return;
      setLines(found);
      setLoadingLyrics(false);
      if (found.length && !opts.initialLine) {
        const ms = (openedAtTime || 0) * 1000;
        let idx = found.findIndex((l) => l.timestampMs >= ms) - 1;
        if (idx < 0) idx = 0;
        const picked = found.slice(idx, idx + 2);
        setSelectedIds(picked.map((p) => p.id));
        setDesign((prev) => ({
          ...prev,
          lyricText: picked.map((p) => p.text).join("\n"),
        }));
      }
    });
    extractSafePalette(track?.cover, track?.title).then((pal) => {
      if (alive && pal?.length) setCoverSwatches(pal);
    });
    return () => { alive = false; };
  }, [track, openedAtTime, opts.initialLine]);

  // Preload canvas-safe assets
  const assetsRef = useRef({
    coverImg: null,
    photoImg: null,
    palette: [],
    posterCoverImgs: [],
    subjectCanvas: null,
    cardCanvases: [],
  });
  const [assetTick, setAssetTick] = useState(0);
  const [loadedPhotoImg, setLoadedPhotoImg] = useState(null);

  useEffect(() => {
    let alive = true;
    const coverSrc = design.coverUrl;
    const photoSrc = design.bgType === "photo" ? design.photoUrl : "";
    const slotCovers = design.posterCards.map((c) => c.cover || coverSrc);
    Promise.all([
      loadSafeCanvasImage(coverSrc, `${design.trackTitle}|${design.artistName}`),
      photoSrc ? loadSafeCanvasImage(photoSrc, "photo") : Promise.resolve(null),
      extractSafePalette(coverSrc, design.trackTitle),
      Promise.all(slotCovers.map((u, idx) => loadSafeCanvasImage(u, `slot-${idx}`))),
    ]).then(([coverImg, photoImg, palette, posterCoverImgs]) => {
      if (!alive) return;
      assetsRef.current = {
        ...assetsRef.current,
        coverImg,
        photoImg,
        palette,
        posterCoverImgs,
      };
      setLoadedPhotoImg(photoImg);
      setAssetTick((n) => n + 1);
    });
    return () => { alive = false; };
  }, [design.coverUrl, design.photoUrl, design.bgType, design.trackTitle, design.artistName, design.posterCards]);

  // Rebuild center subject foreground cutout whenever photo / toggle / sensitivity / manual brush changes
  useEffect(() => {
    if (isPoster && design.bgType === "photo" && design.posterSubjectFront && loadedPhotoImg) {
      assetsRef.current.subjectCanvas = buildCenterSubjectCanvas(loadedPhotoImg, {
        sensitivity: design.subjectSensitivity,
        customMaskCanvas: customMaskRef.current,
      });
    } else {
      assetsRef.current.subjectCanvas = null;
    }
    setAssetTick((n) => n + 1);
  }, [isPoster, design.bgType, loadedPhotoImg, design.posterSubjectFront, design.subjectSensitivity, maskRev]);

  // Preview rendering loop (animated ONLY in Poster mode; Lyrics Card is crisp static)
  const canvasRef = useRef(null);
  const designRef = useRef(design);
  designRef.current = design;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ratio = ASPECT_RATIOS[design.aspect] || ASPECT_RATIOS["9:16"];
    const previewW = 540;
    const previewH = Math.round((ratio.h / ratio.w) * previewW);
    canvas.width = previewW;
    canvas.height = previewH;

    const shouldAnimate = isPoster && motionPreview && design.animMotion !== "still";
    if (!shouldAnimate) {
      renderShareFrame(canvas, designRef.current, assetsRef.current, 0.14);
      return undefined;
    }

    let raf = 0;
    const loopMs = 4200;
    const t0 = performance.now();
    const tick = (now) => {
      const p = ((now - t0) % loopMs) / loopMs;
      renderShareFrame(canvas, designRef.current, assetsRef.current, p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPoster, design.aspect, design.animMotion, motionPreview, assetTick, design]);

  const paintBrushAt = useCallback((clientX, clientY) => {
    const canvas = canvasRef.current;
    const photoImg = assetsRef.current.photoImg;
    if (!canvas || !photoImg) return;
    const iw = photoImg.naturalWidth || photoImg.width || 0;
    const ih = photoImg.naturalHeight || photoImg.height || 0;
    if (!iw || !ih) return;

    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((clientX - rect.left) / rect.width) * canvas.width;
    const py = ((clientY - rect.top) / rect.height) * canvas.height;

    // Invert drawImageCover(-20, -20, w+40, h+40, zoom, panX, panY)
    const d = designRef.current;
    const rw = canvas.width + 40;
    const rh = canvas.height + 40;
    const scale = Math.max(rw / iw, rh / ih) * Math.max(1, d.photoZoom || 1);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = -20 + (rw - dw) / 2 + (d.photoPanX || 0) * Math.max(0, (dw - rw) / 2);
    const dy = -20 + (rh - dh) / 2 + (d.photoPanY || 0) * Math.max(0, (dh - rh) / 2);
    const ix = (px - dx) / scale;
    const iy = (py - dy) / scale;

    if (!customMaskRef.current) {
      const mc = document.createElement("canvas");
      const maxM = 240;
      const ms = Math.min(1, maxM / Math.max(iw, ih));
      mc.width = Math.max(32, Math.round(iw * ms));
      mc.height = Math.max(32, Math.round(ih * ms));
      customMaskRef.current = mc;
    }

    const mc = customMaskRef.current;
    const mx = (ix / iw) * mc.width;
    const my = (iy / ih) * mc.height;
    const mctx = mc.getContext("2d");
    mctx.fillStyle = canvasTool === "front" ? "rgba(0, 255, 0, 1)" : "rgba(255, 0, 0, 1)";
    mctx.beginPath();
    mctx.arc(mx, my, Math.max(8, mc.width * 0.055), 0, Math.PI * 2);
    mctx.fill();

    assetsRef.current.subjectCanvas = buildCenterSubjectCanvas(photoImg, {
      sensitivity: d.subjectSensitivity,
      customMaskCanvas: mc,
    });
    setAssetTick((n) => n + 1);
  }, [canvasTool]);

  // Drag on canvas: either pan uploaded photo OR brush subject front/back in Poster mode
  const pointerState = useRef(null);
  const onCanvasPointerDown = (e) => {
    if (design.bgType !== "photo" || !design.photoUrl) return;
    if (isPoster && design.posterSubjectFront && canvasTool !== "pan") {
      pointerState.current = { kind: "brush", id: e.pointerId };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
      paintBrushAt(e.clientX, e.clientY);
      return;
    }
    pointerState.current = {
      kind: "pan",
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      px: design.photoPanX,
      py: design.photoPanY,
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  };
  const onCanvasPointerMove = (e) => {
    const s = pointerState.current;
    if (!s || s.id !== e.pointerId) return;
    if (s.kind === "brush") {
      paintBrushAt(e.clientX, e.clientY);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = (e.clientX - s.x) / Math.max(120, rect.width * 0.45);
    const dy = (e.clientY - s.y) / Math.max(120, rect.height * 0.45);
    setDesign((prev) => ({
      ...prev,
      photoPanX: Math.max(-1, Math.min(1, s.px + dx)),
      photoPanY: Math.max(-1, Math.min(1, s.py + dy)),
    }));
  };
  const onCanvasPointerUp = (e) => {
    if (pointerState.current && pointerState.current.id === e.pointerId) {
      pointerState.current = null;
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    }
  };

  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (photoBlobRef.current) URL.revokeObjectURL(photoBlobRef.current);
    customMaskRef.current = null;
    const url = URL.createObjectURL(file);
    photoBlobRef.current = url;
    setCanvasTool("pan");
    setMaskRev((n) => n + 1);
    setDesign((prev) => ({
      ...prev,
      bgType: "photo",
      photoUrl: url,
      bgBlur: 0,
      bgDim: prev.mode === "poster" ? 10 : 28,
      photoZoom: 1,
      photoPanX: 0,
      photoPanY: 0,
      posterSubjectFront: true,
    }));
    e.target.value = "";
  };

  const resetCustomBrush = () => {
    customMaskRef.current = null;
    setMaskRev((n) => n + 1);
  };

  const toggleLyricLine = (ln) => {
    setSelectedIds((prev) => {
      let next;
      if (prev.includes(ln.id)) next = prev.filter((id) => id !== ln.id);
      else if (prev.length >= 6) next = [...prev.slice(1), ln.id];
      else next = [...prev, ln.id];

      const ordered = lines.filter((item) => next.includes(item.id));
      setDesign((d) => ({
        ...d,
        lyricText: ordered.map((item) => item.text).join("\n"),
      }));
      return next;
    });
  };

  const updatePosterSlot = (slotIdx, patch) => {
    setDesign((prev) => {
      const nextCards = prev.posterCards.map((c, i) => (i === slotIdx ? { ...c, ...patch } : c));
      return { ...prev, posterCards: nextCards };
    });
  };

  const handleSlotTrackPick = (slotIdx, encodedIdx) => {
    const picked = poolTracks[Number(encodedIdx)];
    if (!picked) return;
    updatePosterSlot(slotIdx, {
      id: picked.id || picked.videoId || `pick-${slotIdx}`,
      title: picked.title,
      artistName: picked.artist?.name || "",
      cover: picked.cover || picked.thumbnail || design.coverUrl,
      duration: Number(picked.duration) || 215,
      liked: liked ? liked.has(String(picked.videoId || picked.id)) : false,
    });
  };

  const handleSlotCoverUpload = (slotIdx, e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    updatePosterSlot(slotIdx, { cover: url });
    e.target.value = "";
  };

  const videoSupported = useMemo(() => !!pickSupportedVideoMime() && typeof HTMLCanvasElement.prototype.captureStream === "function", []);

  const runExport = async (viaShare = false) => {
    if (busyExport) return;
    setBusyExport(true);
    setExportPct(4);
    try {
      const activeFmt = isPoster ? saveFmt : "photo";
      const maskArg = { customMaskCanvas: customMaskRef.current };
      let result;
      if (activeFmt === "photo") {
        setExportPct(55);
        result = await exportStaticPng(design, maskArg);
        setExportPct(100);
      } else if (activeFmt === "video" && videoSupported) {
        result = await exportLiveVideo(design, {
          fps: 30,
          durationSec: 4.2,
          onProgress: (p) => setExportPct(p),
          ...maskArg,
        });
      } else {
        result = await exportLiveGif(design, {
          fps: 16,
          durationSec: 3.0,
          onProgress: (p) => setExportPct(p),
          ...maskArg,
        });
      }

      if (viaShare) {
        try {
          const shared = await shareBlobFile({
            ...result,
            title: design.trackTitle,
            text: `${design.trackTitle} — ${design.artistName}`,
          });
          if (shared) {
            pushToast(tx("Berhasil dibagikan", "Shared successfully"));
            return;
          }
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
      }

      triggerBlobDownload(result);
      pushToast(
        activeFmt === "photo"
          ? tx("Foto disimpan", "Photo saved")
          : tx("Foto Live disimpan", "Live photo saved")
      );
    } catch (err) {
      pushToast(err?.message || tx("Gagal mengekspor media", "Export failed"));
    } finally {
      setBusyExport(false);
      setExportPct(0);
    }
  };

  const slotCount = design.posterLayout === "hero1" ? 1 : design.posterLayout === "duo2" ? 2 : 4;
  const swatchPool = [...new Set([...coverSwatches, ...ACCENT_SWATCHES])].slice(0, 10);
  const canBrushSubject = isPoster && design.bgType === "photo" && !!design.photoUrl && design.posterSubjectFront;

  return (
    <div className={`cx-lshare-backdrop ${shown ? "is-open" : ""}`} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cx-lshare-modal" role="dialog" aria-modal="true" aria-label={tx("Bagikan Lirik & Poster", "Share Lyrics & Poster")}>
        {/* Header */}
        <div className="cx-lshare-head">
          <div className="cx-lshare-mode-pills" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={!isPoster}
              className={`cx-lshare-mode-btn ${!isPoster ? "is-active" : ""}`}
              onClick={() => setDesign((d) => ({ ...d, mode: "lyrics" }))}
            >
              <Type size={14} />
              <span>{tx("Kartu Lirik", "Lyric Card")}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isPoster}
              className={`cx-lshare-mode-btn ${isPoster ? "is-active" : ""}`}
              onClick={() => setDesign((d) => ({ ...d, mode: "poster", bgBlur: d.bgType === "photo" ? 0 : d.bgBlur }))}
            >
              <Layers size={14} />
              <span>{tx("Poster 3D", "3D Poster")}</span>
            </button>
          </div>

          <div className="cx-lshare-head-right">
            <div className="cx-lshare-ratios" role="group" aria-label={tx("Rasio", "Aspect ratio")}>
              {Object.values(ASPECT_RATIOS).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`cx-lshare-ratio-btn ${design.aspect === r.id ? "is-active" : ""}`}
                  onClick={() => setDesign((d) => ({ ...d, aspect: r.id }))}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button type="button" className="cx-lshare-close" onClick={onClose} aria-label={tx("Tutup", "Close")}>
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Main Studio Body */}
        <div className="cx-lshare-body">
          {/* Preview Stage */}
          <div className="cx-lshare-stage">
            <div
              className={`cx-lshare-canvas-wrap ${
                design.bgType === "photo" && design.photoUrl
                  ? (canBrushSubject && canvasTool !== "pan" ? "is-brushing" : "is-pannable")
                  : ""
              }`}
              onPointerDown={onCanvasPointerDown}
              onPointerMove={onCanvasPointerMove}
              onPointerUp={onCanvasPointerUp}
              onPointerCancel={onCanvasPointerUp}
            >
              <canvas ref={canvasRef} className="cx-lshare-canvas" />
            </div>

            <div className="cx-lshare-stage-bar">
              {isPoster && (
                <button
                  type="button"
                  className={`cx-lshare-pill-btn ${motionPreview && design.animMotion !== "still" ? "is-active" : ""}`}
                  onClick={() => {
                    if (design.animMotion === "still") {
                      setDesign((d) => ({ ...d, animMotion: "float" }));
                      setMotionPreview(true);
                    } else {
                      setMotionPreview((v) => !v);
                    }
                  }}
                >
                  {motionPreview && design.animMotion !== "still" ? <Pause size={12} /> : <Play size={12} />}
                  <span>{motionPreview && design.animMotion !== "still" ? tx("Gerak Live Aktif", "Live Motion On") : tx("Pratinjau Diam", "Motion Paused")}</span>
                </button>
              )}

              {canBrushSubject && (
                <>
                  <button
                    type="button"
                    className={`cx-lshare-pill-btn ${canvasTool === "pan" ? "is-active" : ""}`}
                    onClick={() => setCanvasTool("pan")}
                  >
                    <span>{tx("Geser Foto", "Pan")}</span>
                  </button>
                  <button
                    type="button"
                    className={`cx-lshare-pill-btn ${canvasTool === "front" ? "is-active" : ""}`}
                    onClick={() => setCanvasTool("front")}
                    title={tx("Sapukan pada objek tengah agar tampil di depan kartu", "Paint center subject to appear in front of cards")}
                  >
                    <User size={12} />
                    <span>{tx("Kuas Depan", "Paint Front")}</span>
                  </button>
                  <button
                    type="button"
                    className={`cx-lshare-pill-btn ${canvasTool === "back" ? "is-active" : ""}`}
                    onClick={() => setCanvasTool("back")}
                    title={tx("Sapukan pada area latar agar kartu muncul di depannya", "Paint background to bring cards in front")}
                  >
                    <span>{tx("Kuas Belakang", "Paint Back")}</span>
                  </button>
                </>
              )}

              {!canBrushSubject && design.bgType === "photo" && design.photoUrl && (
                <span className="cx-lshare-stage-hint">{tx("Geser foto untuk atur posisi", "Drag photo to reposition")}</span>
              )}
            </div>
          </div>

          {/* Customizer Controls */}
          <div className="cx-lshare-panel">
            <div className="cx-lshare-tabs" role="tablist">
              <button type="button" className={`cx-lshare-tab ${tab === "lyrics" ? "is-active" : ""}`} onClick={() => setTab("lyrics")}>
                <Type size={14} />
                <span>{isPoster ? tx("Kartu & Lirik", "Cards & Lyrics") : tx("Lirik", "Lyrics")}</span>
              </button>
              <button type="button" className={`cx-lshare-tab ${tab === "bg" ? "is-active" : ""}`} onClick={() => setTab("bg")}>
                <ImageIcon size={14} />
                <span>{tx("Latar", "Background")}</span>
              </button>
              <button type="button" className={`cx-lshare-tab ${tab === "style" ? "is-active" : ""}`} onClick={() => setTab("style")}>
                <Palette size={14} />
                <span>{tx("Gaya", "Style")}</span>
              </button>
            </div>

            <div className="cx-lshare-scroll cosmicx-scroll">
              {tab === "lyrics" && (
                <>
                  {isPoster && (
                    <div className="cx-lshare-sec">
                      <div className="cx-lshare-label-row">
                        <span className="cx-lshare-label">{tx("Isi Kartu Poster", "Poster Cards")}</span>
                        <span className="cx-lshare-val">{slotCount} {tx("kartu", "cards")}</span>
                      </div>
                      {Array.from({ length: slotCount }).map((_, idx) => {
                        const slot = design.posterCards[idx] || {};
                        return (
                          <div key={idx} className="cx-lshare-slot-card">
                            <div className="cx-lshare-slot-head">
                              <span>{tx(`Kartu ${idx + 1}`, `Card ${idx + 1}`)}</span>
                              <label className="cx-lshare-pill-btn" style={{ height: 24, padding: "0 8px", fontSize: 11 }}>
                                <Upload size={11} />
                                <span>{tx("Cover", "Cover")}</span>
                                <input type="file" accept="image/*" hidden onChange={(e) => handleSlotCoverUpload(idx, e)} />
                              </label>
                            </div>
                            {poolTracks.length > 1 && (
                              <select
                                className="cx-lshare-select"
                                value=""
                                onChange={(e) => handleSlotTrackPick(idx, e.target.value)}
                              >
                                <option value="">{tx("Pilih dari antrean / riwayat…", "Pick from queue / history…")}</option>
                                {poolTracks.map((pt, pi) => (
                                  <option key={pi} value={String(pi)}>{pt.title} — {pt.artist?.name || ""}</option>
                                ))}
                              </select>
                            )}
                            <input
                              type="text"
                              className="cx-lshare-input"
                              value={slot.title || ""}
                              placeholder={tx("Judul lagu", "Song title")}
                              onChange={(e) => updatePosterSlot(idx, { title: e.target.value })}
                            />
                            <input
                              type="text"
                              className="cx-lshare-input"
                              value={slot.artistName || ""}
                              placeholder={tx("Nama artis", "Artist name")}
                              onChange={(e) => updatePosterSlot(idx, { artistName: e.target.value })}
                            />
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        className={`cx-lshare-opt ${design.posterShowLyric ? "is-active" : ""}`}
                        onClick={() => setDesign((d) => ({ ...d, posterShowLyric: !d.posterShowLyric }))}
                      >
                        <Check size={13} />
                        <span>{tx("Tampilkan kutipan lirik di poster", "Show lyric quote on poster")}</span>
                      </button>
                    </div>
                  )}

                  {(!isPoster || design.posterShowLyric) && (
                    <>
                      <div className="cx-lshare-sec">
                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Teks Lirik", "Lyric Text")}</span>
                          <span className="cx-lshare-val">{tx("Bisa diedit bebas", "Editable")}</span>
                        </div>
                        <textarea
                          className="cx-lshare-textarea"
                          value={design.lyricText}
                          placeholder={tx("Ketuk baris lirik di bawah atau ketik sendiri…", "Tap lyric lines below or type your own…")}
                          onChange={(e) => setDesign((d) => ({ ...d, lyricText: e.target.value }))}
                        />
                      </div>

                      <div className="cx-lshare-sec">
                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Pilih Baris Lirik (maks 6)", "Select Lyric Lines (max 6)")}</span>
                          {loadingLyrics && <span className="cx-lshare-val">{tx("Memuat…", "Loading…")}</span>}
                        </div>
                        {lines.length > 0 ? (
                          <div className="cx-lshare-lyric-list cosmicx-scroll">
                            {lines.map((ln) => (
                              <button
                                key={ln.id}
                                type="button"
                                className={`cx-lshare-lyric-item ${selectedIds.includes(ln.id) ? "is-selected" : ""}`}
                                onClick={() => toggleLyricLine(ln)}
                              >
                                {ln.text}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="cx-lshare-stage-hint">
                            {loadingLyrics
                              ? tx("Mencari lirik lagu…", "Fetching lyrics…")
                              : tx("Lirik tidak ditemukan otomatis — kamu bisa tulis lirik secara manual di atas.", "No synced lyrics found — type any lyric manually above.")}
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}

              {tab === "bg" && (
                <>
                  <div className="cx-lshare-sec">
                    <span className="cx-lshare-label">{tx("Jenis Latar", "Background Type")}</span>
                    <div className="cx-lshare-grid-btns">
                      {[
                        ["photo", tx("Foto Sendiri", "Custom Photo")],
                        ["cover", tx("Blur Cover", "Cover Blur")],
                        ["mesh", tx("Mesh Warna", "Color Mesh")],
                        ["gradient", tx("Gradien", "Gradient")],
                        ["solid", tx("Polos", "Solid")],
                      ].map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          className={`cx-lshare-opt ${design.bgType === id ? "is-active" : ""}`}
                          onClick={() => setDesign((d) => ({
                            ...d,
                            bgType: id,
                            bgBlur: id === "cover" ? Math.max(24, d.bgBlur || 40) : (id === "photo" ? 0 : d.bgBlur),
                          }))}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="cx-lshare-sec">
                    <label className="cx-lshare-upload">
                      <Upload size={16} />
                      <span>{design.photoUrl ? tx("Ganti Foto Latar…", "Replace Background Photo…") : tx("Upload Foto untuk Poster / Lirik…", "Upload Photo for Poster / Lyrics…")}</span>
                      <input type="file" accept="image/*" hidden onChange={handlePhotoUpload} />
                    </label>
                    {design.bgType === "photo" && design.photoUrl && (
                      <>
                        {isPoster && (
                          <div className="cx-lshare-slot-card">
                            <button
                              type="button"
                              className={`cx-lshare-opt ${design.posterSubjectFront ? "is-active" : ""}`}
                              onClick={() => setDesign((d) => ({ ...d, posterSubjectFront: !d.posterSubjectFront }))}
                            >
                              <User size={13} />
                              <span>{tx("Kartu di Belakang Objek Tengah", "Cards Behind Center Subject")}</span>
                            </button>
                            {design.posterSubjectFront && (
                              <>
                                <div className="cx-lshare-label-row">
                                  <span className="cx-lshare-label">{tx("Sensitivitas Potong", "Cutout Sensitivity")}</span>
                                  <span className="cx-lshare-val">{design.subjectSensitivity}%</span>
                                </div>
                                <input
                                  type="range" min="10" max="90" step="2"
                                  className="cx-lshare-range"
                                  value={design.subjectSensitivity}
                                  onChange={(e) => setDesign((d) => ({ ...d, subjectSensitivity: Number(e.target.value) }))}
                                />
                                <button type="button" className="cx-lshare-opt" onClick={resetCustomBrush}>
                                  <RotateCcw size={13} />
                                  <span>{tx("Reset Kuas Potong", "Reset Cutout Brush")}</span>
                                </button>
                              </>
                            )}
                          </div>
                        )}

                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Zoom Foto", "Photo Zoom")}</span>
                          <span className="cx-lshare-val">{Math.round(design.photoZoom * 100)}%</span>
                        </div>
                        <input
                          type="range" min="1" max="2.4" step="0.05"
                          className="cx-lshare-range"
                          value={design.photoZoom}
                          onChange={(e) => setDesign((d) => ({ ...d, photoZoom: Number(e.target.value) }))}
                        />
                        <button
                          type="button"
                          className="cx-lshare-opt"
                          onClick={() => setDesign((d) => ({ ...d, photoZoom: 1, photoPanX: 0, photoPanY: 0 }))}
                        >
                          <RotateCcw size={13} />
                          <span>{tx("Reset Posisi Foto", "Reset Photo Position")}</span>
                        </button>
                      </>
                    )}
                  </div>

                  {design.bgType === "gradient" && (
                    <div className="cx-lshare-sec">
                      <span className="cx-lshare-label">{tx("Preset Gradien", "Gradient Presets")}</span>
                      <div className="cx-lshare-preset-row">
                        {BG_PRESETS.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            title={p.name}
                            className={`cx-lshare-preset-chip ${design.bgPresetId === p.id ? "is-active" : ""}`}
                            style={{ background: `linear-gradient(155deg, ${p.colors[0]}, ${p.colors[1]})` }}
                            onClick={() => setDesign((d) => ({ ...d, bgPresetId: p.id }))}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {design.bgType === "solid" && (
                    <div className="cx-lshare-sec">
                      <div className="cx-lshare-label-row">
                        <span className="cx-lshare-label">{tx("Warna Latar", "Background Color")}</span>
                        <input
                          type="color"
                          className="cx-lshare-color-input"
                          value={design.bgSolidColor}
                          onChange={(e) => setDesign((d) => ({ ...d, bgSolidColor: e.target.value }))}
                        />
                      </div>
                    </div>
                  )}

                  {(design.bgType === "photo" || design.bgType === "cover") && (
                    <div className="cx-lshare-sec">
                      <div className="cx-lshare-label-row">
                        <span className="cx-lshare-label">{tx("Blur Latar", "Background Blur")}</span>
                        <span className="cx-lshare-val">{design.bgBlur}px</span>
                      </div>
                      <input
                        type="range" min="0" max="60" step="2"
                        className="cx-lshare-range"
                        value={design.bgBlur}
                        onChange={(e) => setDesign((d) => ({ ...d, bgBlur: Number(e.target.value) }))}
                      />
                    </div>
                  )}

                  <div className="cx-lshare-sec">
                    <div className="cx-lshare-label-row">
                      <span className="cx-lshare-label">{tx("Gelapkan Latar", "Dim Background")}</span>
                      <span className="cx-lshare-val">{design.bgDim}%</span>
                    </div>
                    <input
                      type="range" min="0" max="78" step="2"
                      className="cx-lshare-range"
                      value={design.bgDim}
                      onChange={(e) => setDesign((d) => ({ ...d, bgDim: Number(e.target.value) }))}
                    />
                  </div>
                </>
              )}

              {tab === "style" && (
                <>
                  <div className="cx-lshare-sec">
                    <span className="cx-lshare-label">{tx("Rasio Kanvas", "Canvas Ratio")}</span>
                    <div className="cx-lshare-grid-btns">
                      {Object.values(ASPECT_RATIOS).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          className={`cx-lshare-opt ${design.aspect === r.id ? "is-active" : ""}`}
                          onClick={() => setDesign((d) => ({ ...d, aspect: r.id }))}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isPoster && (
                    <>
                      <div className="cx-lshare-sec">
                        <span className="cx-lshare-label">{tx("Tata Letak Poster", "Poster Layout")}</span>
                        <div className="cx-lshare-grid-btns">
                          {[
                            ["collage4", tx("4 Kartu", "4 Cards")],
                            ["duo2", tx("2 Kartu", "2 Cards")],
                            ["hero1", tx("1 Kartu Fokus", "1 Hero Card")],
                          ].map(([id, lbl]) => (
                            <button
                              key={id}
                              type="button"
                              className={`cx-lshare-opt ${design.posterLayout === id ? "is-active" : ""}`}
                              onClick={() => setDesign((d) => ({ ...d, posterLayout: id }))}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="cx-lshare-sec">
                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Kemiringan 3D", "3D Tilt")}</span>
                          <span className="cx-lshare-val">{design.posterTilt}%</span>
                        </div>
                        <input
                          type="range" min="0" max="150" step="5"
                          className="cx-lshare-range"
                          value={design.posterTilt}
                          onChange={(e) => setDesign((d) => ({ ...d, posterTilt: Number(e.target.value) }))}
                        />
                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Ukuran Kartu", "Card Scale")}</span>
                          <span className="cx-lshare-val">{design.posterScale}%</span>
                        </div>
                        <input
                          type="range" min="70" max="130" step="5"
                          className="cx-lshare-range"
                          value={design.posterScale}
                          onChange={(e) => setDesign((d) => ({ ...d, posterScale: Number(e.target.value) }))}
                        />
                        <div className="cx-lshare-label-row">
                          <span className="cx-lshare-label">{tx("Jarak Sebaran", "Card Spread")}</span>
                          <span className="cx-lshare-val">{design.posterSpread}%</span>
                        </div>
                        <input
                          type="range" min="55" max="120" step="5"
                          className="cx-lshare-range"
                          value={design.posterSpread}
                          onChange={(e) => setDesign((d) => ({ ...d, posterSpread: Number(e.target.value) }))}
                        />
                      </div>
                    </>
                  )}

                  <div className="cx-lshare-sec">
                    <span className="cx-lshare-label">{tx("Tema Kartu", "Card Theme")}</span>
                    <div className="cx-lshare-grid-btns">
                      {(isPoster
                        ? [
                            ["glass-dark", tx("Glass Gelap", "Dark Glass")],
                            ["glass-light", tx("Glass Terang", "Light Glass")],
                            ["midnight", tx("Midnight", "Midnight")],
                            ["tinted", tx("Tinted", "Tinted")],
                          ]
                        : [
                            ["glass-dark", tx("Glass Gelap", "Dark Glass")],
                            ["glass-light", tx("Glass Terang", "Light Glass")],
                            ["noir", tx("Noir", "Noir")],
                            ["paper", tx("Kertas", "Paper")],
                            ["neon", tx("Neon", "Neon")],
                            ["minimal", tx("Minimal", "Minimal")],
                          ]
                      ).map(([id, lbl]) => (
                        <button
                          key={id}
                          type="button"
                          className={`cx-lshare-opt ${design.cardTheme === id ? "is-active" : ""}`}
                          onClick={() => setDesign((d) => ({ ...d, cardTheme: id }))}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {!isPoster && (
                    <div className="cx-lshare-sec">
                      <span className="cx-lshare-label">{tx("Tipografi", "Typography")}</span>
                      <div className="cx-lshare-grid-btns">
                        {[
                          ["sans", "Sans"],
                          ["serif", "Serif"],
                          ["mono", "Mono"],
                          ["display", "Display"],
                        ].map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            className={`cx-lshare-opt ${design.fontStyle === id ? "is-active" : ""}`}
                            onClick={() => setDesign((d) => ({ ...d, fontStyle: id }))}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                      <div className="cx-lshare-label-row">
                        <span className="cx-lshare-label">{tx("Ukuran Lirik", "Font Size")}</span>
                        <span className="cx-lshare-val">{design.fontSize}px</span>
                      </div>
                      <input
                        type="range" min="28" max="68" step="2"
                        className="cx-lshare-range"
                        value={design.fontSize}
                        onChange={(e) => setDesign((d) => ({ ...d, fontSize: Number(e.target.value) }))}
                      />
                      <div className="cx-lshare-grid-btns">
                        <button
                          type="button"
                          className={`cx-lshare-opt ${design.textAlign === "left" ? "is-active" : ""}`}
                          onClick={() => setDesign((d) => ({ ...d, textAlign: "left" }))}
                        >
                          <AlignLeft size={13} />
                          <span>{tx("Rata Kiri", "Left")}</span>
                        </button>
                        <button
                          type="button"
                          className={`cx-lshare-opt ${design.textAlign === "center" ? "is-active" : ""}`}
                          onClick={() => setDesign((d) => ({ ...d, textAlign: "center" }))}
                        >
                          <AlignCenter size={13} />
                          <span>{tx("Tengah", "Center")}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="cx-lshare-sec">
                    <span className="cx-lshare-label">{tx("Warna Aksen", "Accent Color")}</span>
                    <div className="cx-lshare-swatches">
                      {swatchPool.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`cx-lshare-swatch ${design.accentColor === c ? "is-active" : ""}`}
                          style={{ background: c }}
                          onClick={() => setDesign((d) => ({ ...d, accentColor: c }))}
                          aria-label={c}
                        />
                      ))}
                      <input
                        type="color"
                        className="cx-lshare-color-input"
                        value={design.accentColor.startsWith("#") ? design.accentColor : "#ffffff"}
                        onChange={(e) => setDesign((d) => ({ ...d, accentColor: e.target.value }))}
                        aria-label={tx("Pilih warna aksen", "Custom accent")}
                      />
                    </div>
                  </div>

                  {isPoster && (
                    <div className="cx-lshare-sec">
                      <span className="cx-lshare-label">{tx("Gerakan Kartu Poster", "Poster Card Motion")}</span>
                      <div className="cx-lshare-grid-btns">
                        {[
                          ["float", tx("Melayang 3D", "3D Float")],
                          ["sway", tx("Ayun 3D", "3D Sway")],
                          ["pulse", tx("Denyut Beat", "Beat Bounce")],
                          ["still", tx("Diam", "Static")],
                        ].map(([id, lbl]) => (
                          <button
                            key={id}
                            type="button"
                            className={`cx-lshare-opt ${design.animMotion === id ? "is-active" : ""}`}
                            onClick={() => {
                              setDesign((d) => ({ ...d, animMotion: id }));
                              if (id !== "still") setMotionPreview(true);
                            }}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="cx-lshare-sec">
                    <span className="cx-lshare-label">{tx("Elemen Kartu", "Card Elements")}</span>
                    <div className="cx-lshare-toggles">
                      <button
                        type="button"
                        className={`cx-lshare-opt ${design.showSparkles ? "is-active" : ""}`}
                        onClick={() => setDesign((d) => ({ ...d, showSparkles: !d.showSparkles }))}
                      >
                        <Sparkles size={13} />
                        <span>{tx("Kilau ✦", "Sparkles ✦")}</span>
                      </button>
                      {!isPoster && (
                        <>
                          <button
                            type="button"
                            className={`cx-lshare-opt ${design.showCover ? "is-active" : ""}`}
                            onClick={() => setDesign((d) => ({ ...d, showCover: !d.showCover }))}
                          >
                            <span>{tx("Cover", "Cover")}</span>
                          </button>
                          <button
                            type="button"
                            className={`cx-lshare-opt ${design.showTimestamp ? "is-active" : ""}`}
                            onClick={() => setDesign((d) => ({ ...d, showTimestamp: !d.showTimestamp }))}
                          >
                            <span>{tx("Progress Bar", "Progress Bar")}</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className={`cx-lshare-opt ${design.showWatermark ? "is-active" : ""}`}
                        onClick={() => setDesign((d) => ({ ...d, showWatermark: !d.showWatermark }))}
                      >
                        <span>{tx("Logo Cosmicx", "Cosmicx Mark")}</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Export / Save Footer */}
            <div className="cx-lshare-foot">
              {isPoster && (
                <div className="cx-lshare-export-formats" role="group" aria-label={tx("Format simpan", "Save format")}>
                  <button
                    type="button"
                    className={`cx-lshare-fmt-btn ${saveFmt === "photo" ? "is-active" : ""}`}
                    onClick={() => setSaveFmt("photo")}
                  >
                    <FileImage size={13} />
                    <span>{tx("Foto (PNG)", "Photo (PNG)")}</span>
                  </button>
                  <button
                    type="button"
                    className={`cx-lshare-fmt-btn ${saveFmt === "video" ? "is-active" : ""}`}
                    disabled={!videoSupported}
                    title={!videoSupported ? tx("Browser belum dukung video recorder", "Video recorder unsupported") : undefined}
                    onClick={() => {
                      setSaveFmt("video");
                      if (design.animMotion === "still") setDesign((d) => ({ ...d, animMotion: "float" }));
                      setMotionPreview(true);
                    }}
                  >
                    <Film size={13} />
                    <span>{tx("Live Video", "Live Video")}</span>
                  </button>
                  <button
                    type="button"
                    className={`cx-lshare-fmt-btn ${saveFmt === "gif" ? "is-active" : ""}`}
                    onClick={() => {
                      setSaveFmt("gif");
                      if (design.animMotion === "still") setDesign((d) => ({ ...d, animMotion: "float" }));
                      setMotionPreview(true);
                    }}
                  >
                    <Sparkles size={13} />
                    <span>{tx("Live GIF", "Live GIF")}</span>
                  </button>
                </div>
              )}

              <div className="cx-lshare-foot-actions">
                <button
                  type="button"
                  className="cx-lshare-save-btn"
                  disabled={busyExport}
                  onClick={() => runExport(false)}
                >
                  <Download size={16} />
                  <span>
                    {busyExport
                      ? tx(`Merender ${exportPct}%…`, `Rendering ${exportPct}%…`)
                      : !isPoster || saveFmt === "photo"
                        ? tx("Simpan Foto (PNG)", "Save Photo (PNG)")
                        : tx("Simpan Foto Live", "Save Live Photo")}
                  </span>
                  {busyExport && <span className="cx-lshare-progress" style={{ width: `${exportPct}%` }} />}
                </button>

                {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
                  <button
                    type="button"
                    className="cx-lshare-share-btn"
                    disabled={busyExport}
                    onClick={() => runExport(true)}
                    aria-label={tx("Bagikan file", "Share file")}
                    title={tx("Bagikan file", "Share file")}
                  >
                    <Share2 size={17} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
