// src/lib/lyricShareRenderer.js
// Language: JavaScript / Canvas 2D + 3D perspective compositor, foreground subject depth cutout, and PNG/Video/GIF exporter.

import { Api } from "./api.js";
import { cleanTrackTitleForLyrics, formatTime, hashStr } from "./utils.js";
import { extractFluidColors, getCachedFluidColors } from "./FluidBackground.jsx";
import { encodeAnimatedGif } from "./gifEncoder.js";

export const ASPECT_RATIOS = {
  "9:16": { id: "9:16", w: 1080, h: 1920, gifW: 450, label: "9:16" },
  "4:5": { id: "4:5", w: 1080, h: 1350, gifW: 480, label: "4:5" },
  "1:1": { id: "1:1", w: 1080, h: 1080, gifW: 540, label: "1:1" },
};

export const BG_PRESETS = [
  { id: "obsidian", name: "Obsidian", colors: ["#14151a", "#07080b"], angle: 160 },
  { id: "midnight", name: "Midnight", colors: ["#16223f", "#090c16"], angle: 145 },
  { id: "rose", name: "Rose Dusk", colors: ["#4a1936", "#130914"], angle: 150 },
  { id: "ocean", name: "Ocean Mist", colors: ["#0f3443", "#0b1320"], angle: 165 },
  { id: "emerald", name: "Emerald", colors: ["#0d382c", "#07110e"], angle: 155 },
  { id: "amber", name: "Warm Amber", colors: ["#4b2816", "#140b07"], angle: 150 },
  { id: "violet", name: "Aurora", colors: ["#341f57", "#110a1f"], angle: 140 },
  { id: "cream", name: "Cream Paper", colors: ["#f2ece1", "#ded4c3"], angle: 170, light: true },
];

export const ACCENT_SWATCHES = [
  "#ffffff", "#ff3b5c", "#f472b6", "#a78bfa", "#60a5fa", "#34d399", "#fbbf24", "#fb7185",
];

const FONT_FAMILIES = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, "Segoe UI", sans-serif',
  serif: 'Georgia, "Times New Roman", "Playfair Display", serif',
  mono: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
  display: '"SF Pro Display", "Arial Black", Impact, Inter, sans-serif',
};

const safeImageCache = new Map();
const MAX_IMG_CACHE = 48;

function makeProceduralCoverCanvas(seedStr) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d");
  const h = hashStr(String(seedStr || "cosmicx"));
  const hue1 = h % 360;
  const hue2 = (hue1 + 52) % 360;
  const g = ctx.createLinearGradient(0, 0, 256, 256);
  g.addColorStop(0, `hsl(${hue1}, 58%, 36%)`);
  g.addColorStop(1, `hsl(${hue2}, 62%, 14%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.beginPath();
  ctx.arc(128, 128, 66, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.beginPath();
  ctx.arc(128, 128, 22, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

function loadImgElement(src, cors) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => {
      if (typeof img.decode === "function") img.decode().then(() => resolve(img), () => resolve(img));
      else resolve(img);
    };
    img.onerror = () => reject(new Error("image load failed"));
    img.src = src;
  });
}

/**
 * Loads an image in a way that never taints an HTML5 canvas for PNG/Video/GIF export.
 */
export async function loadSafeCanvasImage(src, fallbackSeed = "cosmicx") {
  if (!src) return makeProceduralCoverCanvas(fallbackSeed);
  if (safeImageCache.has(src)) return safeImageCache.get(src);

  let result = null;
  const isLocal = src.startsWith("data:") || src.startsWith("blob:") || src.startsWith("/");
  try {
    result = await loadImgElement(src, !isLocal);
  } catch {
    if (!isLocal) {
      try {
        const res = await fetch(src, { mode: "cors", cache: "reload" });
        if (res.ok) {
          const blob = await res.blob();
          const objUrl = URL.createObjectURL(blob);
          result = await loadImgElement(objUrl, false);
        }
      } catch {
        result = null;
      }
    }
  }

  if (!result) result = makeProceduralCoverCanvas(fallbackSeed);
  if (safeImageCache.size >= MAX_IMG_CACHE) {
    const oldest = safeImageCache.keys().next().value;
    safeImageCache.delete(oldest);
  }
  safeImageCache.set(src, result);
  return result;
}

export async function extractSafePalette(src, fallbackSeed = "cosmicx") {
  if (!src) return defaultPaletteFromSeed(fallbackSeed);
  const cached = getCachedFluidColors(src);
  if (cached && cached.length) return cached.map((rgb) => rgbTupleToCss(rgb));
  try {
    const list = await extractFluidColors(src);
    if (list && list.length) return list.map((rgb) => rgbTupleToCss(rgb));
  } catch {}
  return defaultPaletteFromSeed(fallbackSeed);
}

function rgbTupleToCss(rgb) {
  const r = Math.round(Math.max(0, Math.min(1, rgb[0])) * 255);
  const g = Math.round(Math.max(0, Math.min(1, rgb[1])) * 255);
  const b = Math.round(Math.max(0, Math.min(1, rgb[2])) * 255);
  return `rgb(${r}, ${g}, ${b})`;
}

function defaultPaletteFromSeed(seed) {
  const h = hashStr(String(seed || "cosmicx")) % 360;
  return [
    `hsl(${h}, 58%, 42%)`,
    `hsl(${(h + 38) % 360}, 52%, 28%)`,
    `hsl(${(h + 170) % 360}, 48%, 32%)`,
    `hsl(${(h + 290) % 360}, 54%, 24%)`,
    `hsl(${(h + 95) % 360}, 44%, 20%)`,
  ];
}

function normalizeRawLyricLines(rawLines) {
  if (!Array.isArray(rawLines)) return [];
  const out = [];
  for (let i = 0; i < rawLines.length; i++) {
    const l = rawLines[i];
    if (!l) continue;
    let text = "";
    if (typeof l === "string") text = l;
    else if (Array.isArray(l.text)) text = l.text.map((s) => s?.text || "").join("");
    else if (typeof l.text === "string") text = l.text;
    else if (typeof l.words === "string") text = l.words;
    text = text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const t0 = Number(l.timestamp ?? l.startTimeMs ?? 0) || 0;
    const t1 = Number(l.endtime ?? l.endTimeMs ?? 0) || 0;
    out.push({ id: `ln-${i}-${t0}`, text, timestampMs: t0, endtimeMs: t1 });
  }
  return out;
}

function parseLrcText(lrcStr) {
  const rows = String(lrcStr || "").split(/\r?\n/);
  const lines = [];
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const row of rows) {
    let match;
    const times = [];
    tagRe.lastIndex = 0;
    while ((match = tagRe.exec(row)) !== null) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const fracRaw = match[3] || "0";
      const ms = fracRaw.length === 3 ? parseInt(fracRaw, 10) : parseInt(fracRaw, 10) * (fracRaw.length === 1 ? 100 : 10);
      times.push((min * 60 + sec) * 1000 + ms);
    }
    const clean = row.replace(tagRe, "").trim();
    if (!clean) continue;
    if (times.length) {
      for (const t of times) lines.push({ timestampMs: t, endtimeMs: 0, text: clean });
    } else if (!/^\[[a-z]+:.*\]$/i.test(clean)) {
      lines.push({ timestampMs: 0, endtimeMs: 0, text: clean });
    }
  }
  if (lines.some((l) => l.timestampMs > 0)) lines.sort((a, b) => a.timestampMs - b.timestampMs);
  return lines.map((l, i) => ({ ...l, id: `lrc-${i}-${l.timestampMs}` }));
}

/**
 * Resolves lyrics lines for the track from mounted <am-lyrics> elements or API fallback.
 */
export async function resolveTrackLyrics(track) {
  if (!track) return [];
  const wantTitle = cleanTrackTitleForLyrics(track.title, track.artist?.name || "");

  if (typeof document !== "undefined") {
    const ids = [
      "cosmicx-am-lyrics-npd",
      "cosmicx-am-lyrics-mobile",
      "cosmicx-am-lyrics-desktop",
      "cosmicx-am-lyrics-sidebar",
    ];
    const candidates = [
      ...ids.map((id) => document.getElementById(id)).filter(Boolean),
      ...Array.from(document.querySelectorAll("am-lyrics")),
    ];
    for (const el of candidates) {
      if (el && Array.isArray(el.lyrics) && el.lyrics.length) {
        const elTitle = String(el.songTitle || "").replace(/\u200b/g, "");
        if (!wantTitle || !elTitle || elTitle.toLowerCase() === wantTitle.toLowerCase()) {
          const parsed = normalizeRawLyricLines(el.lyrics);
          if (parsed.length) return parsed;
        }
      }
    }
  }

  try {
    const data = await Api.lyrics({
      title: wantTitle || track.title,
      artist: track.artist?.name || "",
      album: track.album?.title || "",
      duration: track.duration || undefined,
    });
    if (data?.syncedLyrics) {
      const parsed = parseLrcText(data.syncedLyrics);
      if (parsed.length) return parsed;
    }
    if (data?.plainLyrics) {
      const parsed = parseLrcText(data.plainLyrics);
      if (parsed.length) return parsed;
    }
    if (Array.isArray(data?.lines) && data.lines.length) {
      const parsed = normalizeRawLyricLines(data.lines);
      if (parsed.length) return parsed;
    }
  } catch {}

  try {
    const qs = new URLSearchParams({
      track_name: wantTitle || track.title || "",
      artist_name: track.artist?.name || "",
    });
    if (track.duration) qs.set("duration", String(Math.round(track.duration)));
    const res = await fetch(`https://lrclib.net/api/get?${qs.toString()}`);
    if (res.ok) {
      const json = await res.json();
      if (json?.syncedLyrics) {
        const parsed = parseLrcText(json.syncedLyrics);
        if (parsed.length) return parsed;
      }
      if (json?.plainLyrics) {
        const parsed = parseLrcText(json.plainLyrics);
        if (parsed.length) return parsed;
      }
    }
  } catch {}

  return [];
}

/**
 * Extracts a center foreground subject cutout canvas (person/object in the middle)
 * using perceptual color distance from border background prototypes + edge-aware flood fill
 * + morphological cleanup + optional user touch-up mask overlay.
 */
export function buildCenterSubjectCanvas(photoImg, { sensitivity = 50, customMaskCanvas = null } = {}) {
  if (!photoImg) return null;
  const iw = photoImg.naturalWidth || photoImg.width || 0;
  const ih = photoImg.naturalHeight || photoImg.height || 0;
  if (!iw || !ih) return null;

  // Fast segmentation working size
  const maxWork = 220;
  const scale = Math.min(1, maxWork / Math.max(iw, ih));
  const mw = Math.max(32, Math.round(iw * scale));
  const mh = Math.max(32, Math.round(ih * scale));

  const work = document.createElement("canvas");
  work.width = mw;
  work.height = mh;
  const wctx = work.getContext("2d", { willReadFrequently: true });
  wctx.drawImage(photoImg, 0, 0, mw, mh);
  const rgba = wctx.getImageData(0, 0, mw, mh).data;

  // Fast perceptual YCbCr-like coordinates per pixel for accurate background distance
  const N = mw * mh;
  const c0 = new Float32Array(N);
  const c1 = new Float32Array(N);
  const c2 = new Float32Array(N);
  let hasRealAlpha = false;
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    if (rgba[p + 3] < 240) hasRealAlpha = true;
    c0[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    c1[i] = (b - c0[i]) * 0.565 + 128;
    c2[i] = (r - c0[i]) * 0.713 + 128;
  }

  // If the user uploaded an already-transparent PNG cutout, respect its alpha directly!
  if (hasRealAlpha && !customMaskCanvas) {
    const out = document.createElement("canvas");
    const outMax = 1080;
    const oScale = Math.min(1, outMax / Math.max(iw, ih));
    out.width = Math.max(1, Math.round(iw * oScale));
    out.height = Math.max(1, Math.round(ih * oScale));
    out.getContext("2d").drawImage(photoImg, 0, 0, out.width, out.height);
    return out;
  }

  // 1. Sample background pixels along outer left, right, and top strips (skip bottom center where legs/body touch)
  const borderSamples = [];
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const rx = x / mw;
      const ry = y / mh;
      const isLeft = rx < 0.12;
      const isRight = rx > 0.88;
      const isTop = ry < 0.10;
      const isBottomCorner = ry > 0.90 && (rx < 0.18 || rx > 0.82);
      if ((isLeft || isRight || isTop || isBottomCorner) && ((x + y) % 2 === 0)) {
        const idx = y * mw + x;
        borderSamples.push([c0[idx], c1[idx], c2[idx]]);
      }
    }
  }

  // Build 12 representative border background clusters via farthest-point seeding + 3 k-means steps
  const K = Math.min(12, Math.max(1, borderSamples.length));
  const centers = [borderSamples[0] ? borderSamples[0].slice() : [128, 128, 128]];
  for (let k = 1; k < K; k++) {
    let bestIdx = 0;
    let bestD = -1;
    for (let s = 0; s < borderSamples.length; s += 2) {
      const sp = borderSamples[s];
      let minD = Infinity;
      for (let j = 0; j < centers.length; j++) {
        const d0 = sp[0] - centers[j][0];
        const d1 = sp[1] - centers[j][1];
        const d2 = sp[2] - centers[j][2];
        const d = d0 * d0 * 0.65 + d1 * d1 * 1.4 + d2 * d2 * 1.4;
        if (d < minD) minD = d;
      }
      if (minD > bestD) { bestD = minD; bestIdx = s; }
    }
    centers.push(borderSamples[bestIdx].slice());
  }

  for (let iter = 0; iter < 3; iter++) {
    const sum0 = new Float64Array(K);
    const sum1 = new Float64Array(K);
    const sum2 = new Float64Array(K);
    const cnt = new Uint32Array(K);
    for (let s = 0; s < borderSamples.length; s++) {
      const sp = borderSamples[s];
      let best = 0;
      let bestD = Infinity;
      for (let j = 0; j < K; j++) {
        const d0 = sp[0] - centers[j][0];
        const d1 = sp[1] - centers[j][1];
        const d2 = sp[2] - centers[j][2];
        const d = d0 * d0 * 0.65 + d1 * d1 * 1.4 + d2 * d2 * 1.4;
        if (d < bestD) { bestD = d; best = j; }
      }
      sum0[best] += sp[0];
      sum1[best] += sp[1];
      sum2[best] += sp[2];
      cnt[best]++;
    }
    for (let j = 0; j < K; j++) {
      if (cnt[j] > 0) {
        centers[j][0] = sum0[j] / cnt[j];
        centers[j][1] = sum1[j] / cnt[j];
        centers[j][2] = sum2[j] / cnt[j];
      }
    }
  }

  // 2. Compute per-pixel distance to nearest background cluster & local color gradient
  const distBg = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v0 = c0[i], v1 = c1[i], v2 = c2[i];
    let minD = Infinity;
    for (let j = 0; j < K; j++) {
      const d0 = v0 - centers[j][0];
      const d1 = v1 - centers[j][1];
      const d2 = v2 - centers[j][2];
      const d = d0 * d0 * 0.65 + d1 * d1 * 1.45 + d2 * d2 * 1.45;
      if (d < minD) minD = d;
    }
    distBg[i] = Math.sqrt(minD);
  }

  // Map sensitivity (0..100, default 50) -> flood-fill background acceptance threshold
  const sens = Math.max(0, Math.min(100, sensitivity));
  const baseBgThresh = 18 + (sens / 100) * 52; // ~44 at default 50
  const baseStepThresh = 11 + (sens / 100) * 26; // ~24 at default 50

  // 3. Edge-aware flood fill from left, right, top edges + bottom corners
  const isBg = new Uint8Array(N);
  const queue = new Int32Array(N);
  let qHead = 0;
  let qTail = 0;

  const seedPixel = (x, y) => {
    const idx = y * mw + x;
    if (isBg[idx]) return;
    isBg[idx] = 1;
    queue[qTail++] = idx;
  };

  for (let y = 0; y < mh; y++) {
    seedPixel(0, y);
    seedPixel(mw - 1, y);
  }
  for (let x = 0; x < mw; x++) {
    seedPixel(x, 0);
    if (x < mw * 0.18 || x > mw * 0.82) seedPixel(x, mh - 1);
  }

  const dx4 = [-1, 1, 0, 0];
  const dy4 = [0, 0, -1, 1];

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % mw;
    const cy = (cur - cx) / mw;
    const cur0 = c0[cur], cur1 = c1[cur], cur2 = c2[cur];

    for (let d = 0; d < 4; d++) {
      const nx = cx + dx4[d];
      const ny = cy + dy4[d];
      if (nx < 0 || nx >= mw || ny < 0 || ny >= mh) continue;
      const nIdx = ny * mw + nx;
      if (isBg[nIdx]) continue;

      // Protect central subject region slightly more than outer margins
      const rx = nx / mw;
      const ry = ny / mh;
      const centerDistX = Math.abs(rx - 0.5) * 2; // 0 at center, 1 at edge
      const inCenterColumn = centerDistX < 0.44 && ry > 0.16 && ry < 0.96;
      const regionMult = inCenterColumn ? 0.68 : (centerDistX < 0.65 ? 0.88 : 1.15);

      const s0 = c0[nIdx] - cur0;
      const s1 = c1[nIdx] - cur1;
      const s2 = c2[nIdx] - cur2;
      const stepDiff = Math.sqrt(s0 * s0 * 0.65 + s1 * s1 * 1.45 + s2 * s2 * 1.45);

      const bgD = distBg[nIdx];
      const canFlow =
        (bgD < baseBgThresh * regionMult && stepDiff < baseStepThresh * 1.35) ||
        (bgD < baseBgThresh * 0.52 * regionMult) ||
        (stepDiff < baseStepThresh * 0.48 && bgD < baseBgThresh * 1.25 * regionMult);

      if (canFlow) {
        isBg[nIdx] = 1;
        queue[qTail++] = nIdx;
      }
    }
  }

  // Convert to foreground mask (1 = subject, 0 = background), exclude outer 4% border strips so cards at edges stay clean
  let fg = new Uint8Array(N);
  for (let y = 0; y < mh; y++) {
    const ry = y / mh;
    for (let x = 0; x < mw; x++) {
      const rx = x / mw;
      const idx = y * mw + x;
      if (isBg[idx]) {
        fg[idx] = 0;
      } else if (rx < 0.05 || rx > 0.95 || ry < 0.04) {
        fg[idx] = 0;
      } else {
        fg[idx] = 1;
      }
    }
  }

  // Keep only connected components that touch the central corridor (drops stray wall specks behind cards)
  const visited = new Uint8Array(N);
  const kept = new Uint8Array(N);
  const compQueue = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!fg[i] || visited[i]) continue;
    let ch = 0;
    let ct = 0;
    compQueue[ct++] = i;
    visited[i] = 1;
    let touchesCenter = false;
    while (ch < ct) {
      const p = compQueue[ch++];
      const px = p % mw;
      const py = (p - px) / mw;
      const rx = px / mw;
      const ry = py / mh;
      if (rx >= 0.30 && rx <= 0.70 && ry >= 0.16 && ry <= 0.94) touchesCenter = true;
      for (let d = 0; d < 4; d++) {
        const nx = px + dx4[d];
        const ny = py + dy4[d];
        if (nx < 0 || nx >= mw || ny < 0 || ny >= mh) continue;
        const nIdx = ny * mw + nx;
        if (fg[nIdx] && !visited[nIdx]) {
          visited[nIdx] = 1;
          compQueue[ct++] = nIdx;
        }
      }
    }
    if (touchesCenter && ct > N * 0.015) {
      for (let k = 0; k < ct; k++) kept[compQueue[k]] = 1;
    }
  }
  fg = kept;

  // 1-pass majority smoothing (morphological close + denoise)
  const smooth = new Uint8Array(N);
  for (let y = 1; y < mh - 1; y++) {
    for (let x = 1; x < mw - 1; x++) {
      const idx = y * mw + x;
      let sum = 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          sum += fg[(y + oy) * mw + (x + ox)];
        }
      }
      smooth[idx] = sum >= 5 ? 1 : 0;
    }
  }

  // Build alpha mask canvas
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = mw;
  maskCanvas.height = mh;
  const mctx = maskCanvas.getContext("2d");
  const maskImg = mctx.createImageData(mw, mh);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const a = smooth[i] ? 255 : 0;
    maskImg.data[p] = 255;
    maskImg.data[p + 1] = 255;
    maskImg.data[p + 2] = 255;
    maskImg.data[p + 3] = a;
  }
  mctx.putImageData(maskImg, 0, 0);

  // Merge user manual touch-up mask (if painted in Brush mode: white adds subject, black erases subject)
  if (customMaskCanvas) {
    const cmCtx = customMaskCanvas.getContext("2d", { willReadFrequently: true });
    const tmp = document.createElement("canvas");
    tmp.width = mw;
    tmp.height = mh;
    const tctx = tmp.getContext("2d", { willReadFrequently: true });
    tctx.drawImage(customMaskCanvas, 0, 0, mw, mh);
    const brushData = tctx.getImageData(0, 0, mw, mh).data;
    const curMask = mctx.getImageData(0, 0, mw, mh);
    for (let p = 0; p < curMask.data.length; p += 4) {
      const ba = brushData[p + 3];
      if (ba > 20) {
        // Green/white paint = force front (alpha 255), red/dark paint = force back (alpha 0)
        const isFront = brushData[p + 1] > 128;
        curMask.data[p + 3] = isFront ? 255 : 0;
      }
    }
    mctx.putImageData(curMask, 0, 0);
    void cmCtx;
  }

  // Render full-resolution soft-feathered foreground cutout
  const outMax = 1080;
  const outScale = Math.min(1, outMax / Math.max(iw, ih));
  const ow = Math.max(1, Math.round(iw * outScale));
  const oh = Math.max(1, Math.round(ih * outScale));

  const out = document.createElement("canvas");
  out.width = ow;
  out.height = oh;
  const octx = out.getContext("2d");

  octx.save();
  octx.filter = "blur(2px)";
  octx.drawImage(maskCanvas, 0, 0, ow, oh);
  octx.restore();

  octx.globalCompositeOperation = "source-in";
  octx.drawImage(photoImg, 0, 0, ow, oh);
  octx.globalCompositeOperation = "source-over";

  return out;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawImageCover(ctx, img, x, y, w, h, zoom = 1, panX = 0, panY = 0) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.max(w / iw, h / ih) * Math.max(1, zoom);
  const dw = iw * scale;
  const dh = ih * scale;
  const maxShiftX = Math.max(0, (dw - w) / 2);
  const maxShiftY = Math.max(0, (dh - h) / 2);
  const dx = x + (w - dw) / 2 + panX * maxShiftX;
  const dy = y + (h - dh) / 2 + panY * maxShiftY;
  ctx.drawImage(img, dx, dy, dw, dh);
}

function fitTextEllipsis(ctx, text, maxWidth) {
  const str = String(text || "");
  if (ctx.measureText(str).width <= maxWidth) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${str.slice(0, mid)}\u2026`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${str.slice(0, lo)}\u2026` : "\u2026";
}

function wrapLines(ctx, text, maxWidth) {
  const rawParagraphs = String(text || "").split(/\r?\n/);
  const result = [];
  for (const para of rawParagraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width > maxWidth && current) {
        result.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

function drawFourPointSparkle(ctx, x, y, size, alpha = 1, rotation = 0, color = "#ffffff") {
  if (alpha <= 0.01 || size <= 0.5) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 1.45);
  glow.addColorStop(0, "rgba(255,255,255,0.88)");
  glow.addColorStop(0.35, "rgba(255,255,255,0.28)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, size * 1.45, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  const rOuter = size;
  const rInner = size * 0.16;
  ctx.moveTo(0, -rOuter);
  ctx.quadraticCurveTo(rInner, -rInner, rOuter, 0);
  ctx.quadraticCurveTo(rInner, rInner, 0, rOuter);
  ctx.quadraticCurveTo(-rInner, rInner, -rOuter, 0);
  ctx.quadraticCurveTo(-rInner, -rInner, 0, -rOuter);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawCosmicMark(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  const s = size / 32;
  ctx.scale(s, s);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(16, 2);
  ctx.bezierCurveTo(16, 10, 10, 16, 2, 16);
  ctx.bezierCurveTo(10, 16, 16, 22, 16, 30);
  ctx.bezierCurveTo(16, 22, 22, 16, 30, 16);
  ctx.bezierCurveTo(22, 16, 16, 10, 16, 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Builds an offscreen 2D mini-player card canvas matching the glass floating player aesthetic.
 */
function paintMiniPlayerCard({ cardCanvas, track, coverImg, cardTheme, accentColor, progress, livePhase, animMotion, beatEnergy = 0 }) {
  const cw = 420;
  const ch = 532;
  if (cardCanvas.width !== cw || cardCanvas.height !== ch) {
    cardCanvas.width = cw;
    cardCanvas.height = ch;
  }
  const ctx = cardCanvas.getContext("2d");
  ctx.clearRect(0, 0, cw, ch);

  const isLight = cardTheme === "glass-light" || cardTheme === "paper";
  const isMidnight = cardTheme === "midnight";
  const isTinted = cardTheme === "tinted";

  ctx.save();
  roundRectPath(ctx, 2, 2, cw - 4, ch - 4, 42);
  ctx.clip();

  // Base card fill
  const bgGrad = ctx.createLinearGradient(0, 0, cw, ch);
  if (isLight) {
    bgGrad.addColorStop(0, "rgba(250, 250, 253, 0.92)");
    bgGrad.addColorStop(1, "rgba(232, 235, 242, 0.88)");
  } else if (isMidnight) {
    bgGrad.addColorStop(0, "rgba(20, 27, 46, 0.92)");
    bgGrad.addColorStop(1, "rgba(10, 13, 24, 0.94)");
  } else if (isTinted) {
    bgGrad.addColorStop(0, "rgba(28, 28, 34, 0.88)");
    bgGrad.addColorStop(1, "rgba(14, 15, 20, 0.94)");
  } else {
    bgGrad.addColorStop(0, "rgba(32, 34, 40, 0.90)");
    bgGrad.addColorStop(1, "rgba(14, 15, 19, 0.94)");
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, cw, ch);

  // Subtle ambient blurred cover bleed inside glass card
  if (coverImg) {
    ctx.save();
    ctx.globalAlpha = isLight ? 0.14 : 0.22;
    ctx.filter = "blur(36px)";
    drawImageCover(ctx, coverImg, -20, -20, cw + 40, ch + 40);
    ctx.restore();
  }

  if (isTinted && accentColor) {
    ctx.save();
    ctx.globalAlpha = 0.20;
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  // Rim highlight (reacts gently to beat energy in pulse mode)
  const rimGrad = ctx.createLinearGradient(0, 0, cw, ch);
  const rimBoost = beatEnergy * 0.28;
  rimGrad.addColorStop(0, isLight ? "rgba(255,255,255,0.92)" : `rgba(255,255,255,${(0.30 + rimBoost).toFixed(2)})`);
  rimGrad.addColorStop(0.5, isLight ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.08)");
  rimGrad.addColorStop(1, isLight ? "rgba(0,0,0,0.08)" : `rgba(255,255,255,${(0.18 + rimBoost * 0.6).toFixed(2)})`);
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 3;
  roundRectPath(ctx, 3, 3, cw - 6, ch - 6, 41);
  ctx.stroke();

  const ink = isLight ? "#14161c" : "#f4f6fa";
  const inkDim = isLight ? "rgba(20,22,28,0.62)" : "rgba(244,246,250,0.62)";
  const inkFaint = isLight ? "rgba(20,22,28,0.34)" : "rgba(244,246,250,0.34)";

  // Album cover window
  const pad = 26;
  const artW = cw - pad * 2;
  const artH = 268;
  ctx.save();
  roundRectPath(ctx, pad, pad, artW, artH, 28);
  ctx.clip();
  if (coverImg) {
    const zoomBump = animMotion !== "still"
      ? 1.015 + 0.014 * Math.sin(livePhase * Math.PI * 2) + beatEnergy * 0.025
      : 1;
    drawImageCover(ctx, coverImg, pad, pad, artW, artH, zoomBump);
  } else {
    ctx.fillStyle = "#222";
    ctx.fillRect(pad, pad, artW, artH);
  }
  ctx.restore();

  ctx.strokeStyle = isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1.5;
  roundRectPath(ctx, pad, pad, artW, artH, 28);
  ctx.stroke();

  // Brand micro-label ("✦ Cosmicx")
  const brandY = pad + artH + 26;
  drawCosmicMark(ctx, pad + 7, brandY - 5, 13, inkDim);
  ctx.fillStyle = inkDim;
  ctx.font = `600 13px ${FONT_FAMILIES.sans}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Cosmicx", pad + 20, brandY - 4);

  // Song Title + Heart icon
  const titleY = brandY + 25;
  ctx.fillStyle = ink;
  ctx.font = `700 24px ${FONT_FAMILIES.sans}`;
  const titleText = fitTextEllipsis(ctx, track?.title || "Untitled", artW - 40);
  ctx.fillText(titleText, pad, titleY);

  const hx = cw - pad - 14;
  const hy = titleY + 2;
  ctx.save();
  ctx.translate(hx, hy);
  ctx.scale(1 + beatEnergy * 0.16, 1 + beatEnergy * 0.16);
  ctx.strokeStyle = track?.liked ? (accentColor || "#ff4b6e") : inkDim;
  ctx.fillStyle = track?.liked ? (accentColor || "#ff4b6e") : "transparent";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(0, 7);
  ctx.bezierCurveTo(-9, 1, -11, -7, -5.5, -10);
  ctx.bezierCurveTo(-2, -12, 0, -8.5, 0, -6.5);
  ctx.bezierCurveTo(0, -8.5, 2, -12, 5.5, -10);
  ctx.bezierCurveTo(11, -7, 9, 1, 0, 7);
  ctx.closePath();
  if (track?.liked) ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Artist name
  ctx.fillStyle = inkDim;
  ctx.font = `500 16px ${FONT_FAMILIES.sans}`;
  const artistText = fitTextEllipsis(ctx, track?.artistName || "Unknown Artist", artW - 38);
  ctx.fillText(artistText, pad, titleY + 28);

  // Scrubber bar
  const barY = titleY + 60;
  const dur = Math.max(30, Number(track?.duration) || 215);
  const animatedProg = animMotion !== "still"
    ? (progress + livePhase * 0.045) % 1
    : progress;
  const clampedProg = Math.max(0.05, Math.min(0.95, animatedProg));
  const curSec = Math.round(dur * clampedProg);
  const remSec = Math.max(0, Math.round(dur - curSec));

  ctx.fillStyle = inkFaint;
  roundRectPath(ctx, pad, barY, artW, 5, 2.5);
  ctx.fill();

  const fillW = Math.max(8, artW * clampedProg);
  ctx.fillStyle = ink;
  roundRectPath(ctx, pad, barY, fillW, 5, 2.5);
  ctx.fill();

  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.arc(pad + fillW, barY + 2.5, 6.5 + beatEnergy * 1.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = inkDim;
  ctx.font = `600 12.5px ${FONT_FAMILIES.sans}`;
  ctx.textAlign = "left";
  ctx.fillText(formatTime(curSec), pad, barY + 20);
  ctx.textAlign = "right";
  ctx.fillText(`-${formatTime(remSec)}`, pad + artW, barY + 20);

  // Transport controls (<< || >>)
  const ctrlY = barY + 52;
  const cx = cw / 2;
  ctx.fillStyle = ink;

  const drawDoubleTri = (tx, dir) => {
    ctx.save();
    ctx.translate(tx, ctrlY);
    ctx.scale(dir, 1);
    for (const ox of [-10, 3]) {
      ctx.beginPath();
      ctx.moveTo(ox, -11);
      ctx.lineTo(ox + 13, 0);
      ctx.lineTo(ox, 11);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  };
  drawDoubleTri(cx - 74, -1);
  drawDoubleTri(cx + 74, 1);

  roundRectPath(ctx, cx - 12, ctrlY - 14, 8, 28, 3);
  ctx.fill();
  roundRectPath(ctx, cx + 4, ctrlY - 14, 8, 28, 3);
  ctx.fill();

  // Volume row at bottom
  const volY = ch - 28;
  ctx.strokeStyle = inkDim;
  ctx.fillStyle = inkDim;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(pad, volY - 3);
  ctx.lineTo(pad + 4, volY - 3);
  ctx.lineTo(pad + 9, volY - 7);
  ctx.lineTo(pad + 9, volY + 7);
  ctx.lineTo(pad + 4, volY + 3);
  ctx.lineTo(pad, volY + 3);
  ctx.closePath();
  ctx.fill();

  const volBarX = pad + 20;
  const volBarW = artW - 42;
  ctx.fillStyle = inkFaint;
  roundRectPath(ctx, volBarX, volY - 2, volBarW, 4, 2);
  ctx.fill();
  ctx.fillStyle = inkDim;
  roundRectPath(ctx, volBarX, volY - 2, volBarW * 0.72, 4, 2);
  ctx.fill();

  const rx = pad + artW - 11;
  ctx.fillStyle = inkDim;
  ctx.beginPath();
  ctx.moveTo(rx, volY - 3);
  ctx.lineTo(rx + 4, volY - 3);
  ctx.lineTo(rx + 9, volY - 7);
  ctx.lineTo(rx + 9, volY + 7);
  ctx.lineTo(rx + 4, volY + 3);
  ctx.lineTo(rx, volY + 3);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(rx + 10, volY, 4.5, -0.7, 0.7);
  ctx.stroke();

  ctx.restore();
}

function project3DPoint(lx, ly, w, h, cx, cy, rx, ry, rz, scale, dz = 0, focal = 1100) {
  let x = lx - w / 2;
  let y = ly - h / 2;
  let z = 0;

  // Rotate Z
  const cz = Math.cos(rz), sz = Math.sin(rz);
  let x1 = x * cz - y * sz;
  let y1 = x * sz + y * cz;
  x = x1;
  y = y1;

  // Rotate Y
  const cyA = Math.cos(ry), syA = Math.sin(ry);
  x1 = x * cyA + z * syA;
  let z1 = -x * syA + z * cyA;
  x = x1;
  z = z1;

  // Rotate X
  const cxA = Math.cos(rx), sxA = Math.sin(rx);
  y1 = y * cxA - z * sxA;
  z1 = y * sxA + z * cxA;
  y = y1;
  z = z1 + dz;

  const p = focal / Math.max(220, focal + z);
  return [cx + x * scale * p, cy + y * scale * p];
}

function drawTexturedTriangle(ctx, img, sx0, sy0, sx1, sy1, sx2, sy2, dx0, dy0, dx1, dy1, dx2, dy2) {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-6) return;

  const mx = (dx0 + dx1 + dx2) / 3;
  const my = (dy0 + dy1 + dy2) / 3;
  const expand = (px, py) => {
    const vx = px - mx;
    const vy = py - my;
    const len = Math.hypot(vx, vy) || 1;
    return [px + (vx / len) * 0.55, py + (vy / len) * 0.55];
  };
  const [ex0, ey0] = expand(dx0, dy0);
  const [ex1, ey1] = expand(dx1, dy1);
  const [ex2, ey2] = expand(dx2, dy2);

  const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom;
  const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom;
  const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom;
  const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom;
  const e = (dx0 * (sx1 * sy2 - sx2 * sy1) + dx1 * (sx2 * sy0 - sx0 * sy2) + dx2 * (sx0 * sy1 - sx1 * sy0)) / denom;
  const f = (dy0 * (sx1 * sy2 - sx2 * sy1) + dy1 * (sx2 * sy0 - sx0 * sy2) + dy2 * (sx0 * sy1 - sx1 * sy0)) / denom;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Projects an offscreen card canvas in 3D perspective onto main canvas and returns projected corner positions for sparkles.
 */
function drawProjected3DCard(ctx, cardCanvas, { cx, cy, rx, ry, rz, scale, dz = 0, shadowLift = 0, sheenPhase }) {
  const w = cardCanvas.width;
  const h = cardCanvas.height;
  const proj = (lx, ly) => project3DPoint(lx, ly, w, h, cx, cy, rx, ry, rz, scale, dz);

  const tl = proj(0, 0);
  const tr = proj(w, 0);
  const br = proj(w, h);
  const bl = proj(0, h);

  // Soft depth-reactive drop shadow
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.56)";
  ctx.shadowBlur = (38 + shadowLift * 14) * scale;
  ctx.shadowOffsetX = Math.sin(ry) * 20 * scale;
  ctx.shadowOffsetY = (20 + shadowLift * 12) * scale;
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.moveTo(tl[0], tl[1]);
  ctx.lineTo(tr[0], tr[1]);
  ctx.lineTo(br[0], br[1]);
  ctx.lineTo(bl[0], bl[1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Subdivided 10x10 perspective mesh
  const cols = 10;
  const rows = 10;
  const pts = [];
  for (let r = 0; r <= rows; r++) {
    const rowPts = [];
    const sy = (r / rows) * h;
    for (let c = 0; c <= cols; c++) {
      const sx = (c / cols) * w;
      const [dx, dy] = proj(sx, sy);
      rowPts.push({ sx, sy, dx, dy });
    }
    pts.push(rowPts);
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p00 = pts[r][c];
      const p10 = pts[r][c + 1];
      const p01 = pts[r + 1][c];
      const p11 = pts[r + 1][c + 1];
      drawTexturedTriangle(ctx, cardCanvas, p00.sx, p00.sy, p10.sx, p10.sy, p11.sx, p11.sy, p00.dx, p00.dy, p10.dx, p10.dy, p11.dx, p11.dy);
      drawTexturedTriangle(ctx, cardCanvas, p00.sx, p00.sy, p11.sx, p11.sy, p01.sx, p01.sy, p00.dx, p00.dy, p11.dx, p11.dy, p01.dx, p01.dy);
    }
  }

  // Animated diagonal glass sheen
  if (sheenPhase != null) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tl[0], tl[1]);
    ctx.lineTo(tr[0], tr[1]);
    ctx.lineTo(br[0], br[1]);
    ctx.lineTo(bl[0], bl[1]);
    ctx.closePath();
    ctx.clip();

    const sweep = -0.45 + ((sheenPhase % 1) * 1.9);
    const minX = Math.min(tl[0], bl[0]);
    const maxX = Math.max(tr[0], br[0]);
    const minY = Math.min(tl[1], tr[1]);
    const maxY = Math.max(bl[1], br[1]);
    const sx = minX + (maxX - minX) * sweep;
    const g = ctx.createLinearGradient(sx - 130, minY, sx + 130, maxY);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.5, "rgba(255,255,255,0.13)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(minX - 40, minY - 40, (maxX - minX) + 80, (maxY - minY) + 80);
    ctx.restore();
  }

  return {
    c1: proj(16, 16),
    c2: proj(w - 16, 16),
    scale,
  };
}

function drawBackgroundLayer(ctx, w, h, state, assets, phase, allowMotion) {
  const { bgType, bgPresetId, bgSolidColor, bgBlur, bgDim, photoZoom, photoPanX, photoPanY, animMotion } = state;
  const preset = BG_PRESETS.find((p) => p.id === bgPresetId) || BG_PRESETS[0];
  const animate = allowMotion && animMotion !== "still";
  const breathe = animate ? 1 + 0.012 * Math.sin(phase * Math.PI * 2) : 1;

  ctx.save();
  ctx.fillStyle = "#090a0e";
  ctx.fillRect(0, 0, w, h);

  if (bgType === "photo" && assets.photoImg) {
    if (bgBlur > 0) ctx.filter = `blur(${Math.round(bgBlur * (w / 1080))}px)`;
    drawImageCover(ctx, assets.photoImg, -20, -20, w + 40, h + 40, (photoZoom || 1) * breathe, photoPanX || 0, photoPanY || 0);
    ctx.filter = "none";
  } else if (bgType === "cover" && assets.coverImg) {
    const blurAmt = Math.max(12, bgBlur || 42) * (w / 1080);
    ctx.filter = `blur(${Math.round(blurAmt)}px) saturate(1.28)`;
    drawImageCover(ctx, assets.coverImg, -40, -40, w + 80, h + 80, 1.06 * breathe, 0, 0);
    ctx.filter = "none";
  } else if (bgType === "mesh") {
    const pal = assets.palette && assets.palette.length >= 3 ? assets.palette : defaultPaletteFromSeed(state.trackTitle);
    const gBase = ctx.createLinearGradient(0, 0, w, h);
    gBase.addColorStop(0, pal[0]);
    gBase.addColorStop(1, pal[1]);
    ctx.fillStyle = gBase;
    ctx.fillRect(0, 0, w, h);

    const t = animate ? phase * Math.PI * 2 : 0.7;
    const blobs = [
      { cx: 0.25 + 0.16 * Math.sin(t), cy: 0.28 + 0.12 * Math.cos(t), r: 0.72, c: pal[2] || pal[0] },
      { cx: 0.78 + 0.14 * Math.cos(t), cy: 0.42 + 0.18 * Math.sin(t + 1.1), r: 0.68, c: pal[3] || pal[1] },
      { cx: 0.48 + 0.20 * Math.sin(t + 2.3), cy: 0.78 + 0.12 * Math.cos(t + 0.8), r: 0.75, c: pal[4] || pal[0] },
    ];
    for (const b of blobs) {
      const rg = ctx.createRadialGradient(b.cx * w, b.cy * h, 0, b.cx * w, b.cy * h, b.r * Math.max(w, h));
      rg.addColorStop(0, b.c);
      rg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  } else if (bgType === "solid") {
    ctx.fillStyle = bgSolidColor || "#111319";
    ctx.fillRect(0, 0, w, h);
  } else {
    const rad = ((preset.angle || 155) * Math.PI) / 180;
    const dx = Math.cos(rad) * w * 0.5;
    const dy = Math.sin(rad) * h * 0.5;
    const grad = ctx.createLinearGradient(w * 0.5 - dx, h * 0.5 - dy, w * 0.5 + dx, h * 0.5 + dy);
    grad.addColorStop(0, preset.colors[0]);
    grad.addColorStop(1, preset.colors[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  }

  // Dim scrim
  const dimOpacity = Math.max(0, Math.min(0.82, (bgDim ?? 24) / 100));
  if (dimOpacity > 0) {
    ctx.fillStyle = `rgba(5, 6, 10, ${dimOpacity})`;
    ctx.fillRect(0, 0, w, h);
  }

  // Soft vignette
  const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.22, w / 2, h / 2, Math.max(w, h) * 0.76);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.40)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  return breathe;
}

const POSTER_SLOTS = {
  collage4: [
    { x: 0.24, y: 0.305, rx: 0.12, ry: 0.32, rz: -0.045, scale: 0.68, phase: 0.0, side: -1 },
    { x: 0.76, y: 0.250, rx: 0.11, ry: -0.32, rz: 0.040, scale: 0.70, phase: 0.28, side: 1 },
    { x: 0.23, y: 0.710, rx: -0.10, ry: 0.34, rz: -0.040, scale: 0.67, phase: 0.54, side: -1 },
    { x: 0.76, y: 0.690, rx: -0.11, ry: -0.32, rz: 0.045, scale: 0.69, phase: 0.79, side: 1 },
  ],
  duo2: [
    { x: 0.31, y: 0.33, rx: 0.11, ry: 0.28, rz: -0.055, scale: 0.88, phase: 0.0, side: -1 },
    { x: 0.69, y: 0.66, rx: -0.10, ry: -0.28, rz: 0.050, scale: 0.90, phase: 0.5, side: 1 },
  ],
  hero1: [
    { x: 0.50, y: 0.49, rx: 0.08, ry: -0.20, rz: -0.025, scale: 1.22, phase: 0.0, side: 1 },
  ],
};

/**
 * Reworked cinematic 3D poster card motion (all harmonics strictly periodic over phase in [0, 1]).
 */
function getPosterMotionOffsets(motion, phase, seedPhase = 0, side = 1) {
  const t = (phase + seedPhase) * Math.PI * 2;
  if (motion === "still") {
    return { dx: 0, dy: 0, dz: 0, drx: 0, dry: 0, drz: 0, ds: 1, shadowLift: 0, beat: 0 };
  }
  if (motion === "sway") {
    // Cinematic figure-8 holographic 3D parallax sweep (cards counter-pivot smoothly)
    const sx = Math.sin(t);
    const sy = Math.sin(t * 2);
    const cx = Math.cos(t);
    return {
      dx: sx * 16 * side,
      dy: sy * 11,
      dz: cx * -55,
      drx: -sy * 0.095,
      dry: sx * 0.155 * side,
      drz: sx * 0.032 * side,
      ds: 1 + 0.02 * cx,
      shadowLift: 0.5 + 0.5 * cx,
      beat: 0,
    };
  }
  if (motion === "pulse") {
    // Snappy double-beat music bounce with smooth cubic ease-out
    const wave = 0.5 + 0.5 * Math.sin(t * 2 - Math.PI * 0.5);
    const beat = wave * wave * wave;
    const sway = Math.sin(t);
    return {
      dx: sway * 6 * side,
      dy: -beat * 20,
      dz: -beat * 75,
      drx: beat * 0.085,
      dry: sway * 0.085 * side,
      drz: beat * 0.022 * side,
      ds: 1 + beat * 0.055,
      shadowLift: beat,
      beat,
    };
  }
  // Default "float": weightless organic dual-harmonic 3D levitation with velocity-coupled banking
  const lift = Math.sin(t) + 0.24 * Math.sin(t * 2 + 0.7);
  const vel = Math.cos(t) + 0.48 * Math.cos(t * 2 + 0.7);
  const driftX = Math.cos(t + 0.45) * 10 * side;
  return {
    dx: driftX,
    dy: -lift * 19,
    dz: Math.sin(t + 0.9) * -48,
    drx: vel * 0.068,
    dry: Math.sin(t + 0.3) * 0.115 * side,
    drz: Math.cos(t + 0.2) * 0.026 * side,
    ds: 1 + 0.022 * Math.sin(t + 0.5),
    shadowLift: Math.max(0, 0.5 + 0.45 * lift),
    beat: 0,
  };
}

/**
 * Draws the customizable Lyrics Card (always static) or 3D Floating Poster (static or live animated).
 */
export function renderShareFrame(canvas, state, assets, phase = 0) {
  const w = canvas.width;
  const h = canvas.height;
  const unit = w / 1080;
  const ctx = canvas.getContext("2d");
  const isPoster = state.mode === "poster";

  ctx.save();
  const breathe = drawBackgroundLayer(ctx, w, h, state, assets, phase, isPoster);

  if (isPoster) {
    const slots = POSTER_SLOTS[state.posterLayout] || POSTER_SLOTS.collage4;
    const tiltFactor = (state.posterTilt ?? 100) / 100;
    const scaleFactor = ((state.posterScale ?? 100) / 100) * (state.aspect === "1:1" ? 0.80 : state.aspect === "4:5" ? 0.90 : 1.0);
    const spreadFactor = (state.posterSpread ?? 100) / 100;

    if (!assets.cardCanvases) assets.cardCanvases = [];
    const sparkleAnchors = [];

    slots.forEach((slot, idx) => {
      const slotTrack = state.posterCards?.[idx] || state.posterCards?.[0] || {
        title: state.trackTitle,
        artistName: state.artistName,
        cover: state.coverUrl,
        duration: state.duration,
        progress: state.progress,
        liked: state.liked,
      };
      const coverImg = assets.posterCoverImgs?.[idx] || assets.coverImg;
      if (!assets.cardCanvases[idx]) assets.cardCanvases[idx] = document.createElement("canvas");
      const cCanvas = assets.cardCanvases[idx];

      const m = getPosterMotionOffsets(state.animMotion, phase, slot.phase, slot.side);

      paintMiniPlayerCard({
        cardCanvas: cCanvas,
        track: slotTrack,
        coverImg,
        cardTheme: state.cardTheme || "glass-dark",
        accentColor: state.accentColor || "#ff4b6e",
        progress: slotTrack.progress ?? (0.28 + idx * 0.16),
        livePhase: phase,
        animMotion: state.animMotion,
        beatEnergy: m.beat,
      });

      const sx = 0.5 + (slot.x - 0.5) * spreadFactor;
      const sy = 0.5 + (slot.y - 0.5) * (state.aspect === "1:1" ? spreadFactor * 0.85 : spreadFactor);
      const cx = sx * w + m.dx * unit;
      const cy = sy * h + m.dy * unit;

      const corners = drawProjected3DCard(ctx, cCanvas, {
        cx,
        cy,
        rx: slot.rx * tiltFactor + m.drx,
        ry: slot.ry * tiltFactor + m.dry,
        rz: slot.rz * tiltFactor + m.drz,
        scale: slot.scale * scaleFactor * m.ds * unit,
        dz: m.dz,
        shadowLift: m.shadowLift,
        sheenPhase: state.animMotion !== "still" ? (phase + slot.phase) % 1 : null,
      });
      sparkleAnchors.push({ ...corners, slotPhase: slot.phase, beat: m.beat });
    });

    // Depth layer: place extracted center subject (person/object) IN FRONT OF the floating song cards!
    if (state.bgType === "photo" && state.posterSubjectFront !== false && assets.subjectCanvas) {
      ctx.save();
      drawImageCover(
        ctx,
        assets.subjectCanvas,
        -20, -20, w + 40, h + 40,
        (state.photoZoom || 1) * breathe,
        state.photoPanX || 0,
        state.photoPanY || 0,
      );
      ctx.restore();
    }

    // Draw twinkling 4-point sparkles cleanly on outer corners
    if (state.showSparkles !== false) {
      sparkleAnchors.forEach(({ c1, c2, scale, slotPhase, beat }) => {
        const sp = phase + slotPhase;
        const sPulse1 = 0.72 + 0.34 * Math.sin(sp * Math.PI * 2) + beat * 0.22;
        const sPulse2 = 0.64 + 0.34 * Math.cos(sp * Math.PI * 2 + 1.3) + beat * 0.18;
        drawFourPointSparkle(ctx, c1[0], c1[1], 24 * scale * sPulse1, Math.min(1, 0.92 * sPulse1), sp * 0.75);
        drawFourPointSparkle(ctx, c2[0], c2[1], 14 * scale * sPulse2, Math.min(1, 0.74 * sPulse2), -sp * 0.6);
      });
    }

    // Optional lyric caption pill overlaid on Poster
    if (state.posterShowLyric && state.lyricText?.trim()) {
      drawPosterLyricOverlay(ctx, w, h, unit, state, phase);
    }

    if (state.showWatermark !== false) {
      drawWatermarkFooter(ctx, w, h, unit, state);
    }

    ctx.restore();
    return;
  }

  // ===== LYRICS CARD MODE (STATIC PHOTO ONLY) =====
  const cardW = Math.round(w * (state.aspect === "9:16" ? 0.84 : 0.82));
  const padX = Math.round(58 * unit);
  const padY = Math.round(54 * unit);
  const fontKey = FONT_FAMILIES[state.fontStyle] ? state.fontStyle : "sans";
  const fontFam = FONT_FAMILIES[fontKey];
  const baseFontPx = Math.round((state.fontSize || 46) * unit);
  const lineH = Math.round(baseFontPx * 1.32);

  ctx.font = `700 ${baseFontPx}px ${fontFam}`;
  const rawLyric = (state.lyricText || "").trim() || state.trackTitle || "\u266a";
  const lines = wrapLines(ctx, rawLyric, cardW - padX * 2).slice(0, 8);

  const headerH = state.showCover !== false ? Math.round(124 * unit) : Math.round(68 * unit);
  const textBlockH = Math.max(lineH, lines.length * lineH);
  const footerH = state.showTimestamp !== false ? Math.round(78 * unit) : Math.round(28 * unit);
  const cardH = Math.min(Math.round(h * 0.80), padY * 2 + headerH + textBlockH + footerH);
  const cardX = Math.round((w - cardW) / 2);
  const cardY = Math.round((h - cardH) / 2);

  const cTheme = state.cardTheme || "glass-dark";
  const isLightCard = cTheme === "glass-light" || cTheme === "paper";
  const isMinimal = cTheme === "minimal";
  const ink = isLightCard ? "#14161c" : "#ffffff";
  const inkDim = isLightCard ? "rgba(20,22,28,0.62)" : "rgba(255,255,255,0.66)";
  const accent = state.accentColor || "#ffffff";

  if (!isMinimal) {
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = 46 * unit;
    ctx.shadowOffsetY = 24 * unit;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 38 * unit);
    if (cTheme === "glass-light") ctx.fillStyle = "rgba(252, 252, 255, 0.86)";
    else if (cTheme === "paper") ctx.fillStyle = "#f4efe6";
    else if (cTheme === "noir") ctx.fillStyle = "rgba(12, 13, 17, 0.94)";
    else if (cTheme === "neon") ctx.fillStyle = "rgba(15, 16, 24, 0.84)";
    else ctx.fillStyle = "rgba(18, 20, 26, 0.78)";
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 38 * unit);
    ctx.clip();
    if (cTheme === "neon") {
      const g = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      g.addColorStop(0, accent);
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = g;
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = cTheme === "neon"
      ? accent
      : (isLightCard ? "rgba(0,0,0,0.10)" : "rgba(255,255,255,0.18)");
    ctx.lineWidth = (cTheme === "neon" ? 3 : 2) * unit;
    roundRectPath(ctx, cardX + 1, cardY + 1, cardW - 2, cardH - 2, 37 * unit);
    ctx.stroke();
    ctx.restore();
  }

  // Header: Cover + Title + Artist
  const headX = cardX + padX;
  const headY = cardY + padY;
  let metaX = headX;
  const artSz = Math.round(88 * unit);

  if (state.showCover !== false) {
    ctx.save();
    roundRectPath(ctx, headX, headY, artSz, artSz, 16 * unit);
    ctx.clip();
    if (assets.coverImg) drawImageCover(ctx, assets.coverImg, headX, headY, artSz, artSz);
    ctx.restore();
    metaX += artSz + Math.round(24 * unit);
  }

  const metaMaxW = cardW - (metaX - cardX) - padX;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink;
  ctx.font = `700 ${Math.round(28 * unit)}px ${FONT_FAMILIES.sans}`;
  ctx.fillText(fitTextEllipsis(ctx, state.trackTitle || "Untitled", metaMaxW), metaX, headY + Math.round(26 * unit));

  ctx.fillStyle = inkDim;
  ctx.font = `500 ${Math.round(22 * unit)}px ${FONT_FAMILIES.sans}`;
  ctx.fillText(fitTextEllipsis(ctx, state.artistName || "Unknown Artist", metaMaxW), metaX, headY + Math.round(60 * unit));

  // Lyric body
  const textAreaTop = headY + headerH;
  const textAreaH = cardH - padY * 2 - headerH - footerH;
  const totalLinesH = lines.length * lineH;
  const startY = textAreaTop + Math.max(lineH * 0.5, (textAreaH - totalLinesH) / 2 + lineH * 0.5);

  const align = state.textAlign === "center" ? "center" : "left";
  const textX = align === "center" ? cardX + cardW / 2 : cardX + padX;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.font = `700 ${baseFontPx}px ${fontFam}`;

  lines.forEach((ln, idx) => {
    const ly = startY + idx * lineH;
    ctx.fillStyle = (accent !== "#ffffff" && idx === 0) ? accent : ink;
    ctx.fillText(ln, textX, ly);
  });

  // Footer scrubber
  const footY = cardY + cardH - padY - Math.round(14 * unit);
  if (state.showTimestamp !== false) {
    const dur = Math.max(30, Number(state.duration) || 215);
    const prog = Math.max(0.06, Math.min(0.94, state.progress || 0.35));
    const barW = cardW - padX * 2;
    ctx.fillStyle = isLightCard ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.16)";
    roundRectPath(ctx, cardX + padX, footY - 16 * unit, barW, 5 * unit, 2.5 * unit);
    ctx.fill();
    ctx.fillStyle = accent === "#ffffff" && isLightCard ? "#14161c" : accent;
    roundRectPath(ctx, cardX + padX, footY - 16 * unit, barW * prog, 5 * unit, 2.5 * unit);
    ctx.fill();

    ctx.fillStyle = inkDim;
    ctx.font = `600 ${Math.round(18 * unit)}px ${FONT_FAMILIES.sans}`;
    ctx.textAlign = "left";
    ctx.fillText(formatTime(Math.round(dur * prog)), cardX + padX, footY + 10 * unit);
    ctx.textAlign = "right";
    ctx.fillText(`-${formatTime(Math.max(0, Math.round(dur * (1 - prog))))}`, cardX + cardW - padX, footY + 10 * unit);
  }

  if (state.showSparkles !== false) {
    drawFourPointSparkle(ctx, cardX + 20 * unit, cardY + 20 * unit, 24 * unit, 0.9, 0.15);
    drawFourPointSparkle(ctx, cardX + cardW - 22 * unit, cardY + cardH - 22 * unit, 16 * unit, 0.8, -0.2);
  }

  if (state.showWatermark !== false) {
    drawWatermarkFooter(ctx, w, h, unit, state);
  }

  ctx.restore();
}

function drawPosterLyricOverlay(ctx, w, h, unit, state, phase) {
  const fontFam = FONT_FAMILIES[state.fontStyle] || FONT_FAMILIES.sans;
  const fSize = Math.round(Math.min(44, Math.max(26, (state.fontSize || 34) * 0.78)) * unit);
  ctx.save();
  ctx.font = `700 ${fSize}px ${fontFam}`;
  const maxW = w * 0.78;
  const lines = wrapLines(ctx, state.lyricText, maxW).slice(0, 3);
  if (!lines.length) { ctx.restore(); return; }

  const lineH = Math.round(fSize * 1.3);
  const boxH = lines.length * lineH + Math.round(44 * unit);
  const boxW = w * 0.86;
  const boxX = (w - boxW) / 2;
  const boxY = h - boxH - Math.round(115 * unit);

  roundRectPath(ctx, boxX, boxY, boxW, boxH, 26 * unit);
  ctx.fillStyle = "rgba(12, 14, 18, 0.72)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 2 * unit;
  ctx.stroke();

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  const startY = boxY + (boxH - lines.length * lineH) / 2 + lineH * 0.5;
  lines.forEach((ln, i) => {
    ctx.save();
    if (state.animMotion !== "still") {
      ctx.shadowColor = state.accentColor || "rgba(255,255,255,0.45)";
      ctx.shadowBlur = (8 + 8 * Math.sin(phase * Math.PI * 2 + i)) * unit;
    }
    ctx.fillText(ln, w / 2, startY + i * lineH);
    ctx.restore();
  });
  ctx.restore();
}

function drawWatermarkFooter(ctx, w, h, unit, state) {
  const y = h - Math.round(46 * unit);
  const isLight = state.bgType === "gradient" && BG_PRESETS.find((p) => p.id === state.bgPresetId)?.light;
  const col = isLight ? "rgba(20, 22, 28, 0.56)" : "rgba(255, 255, 255, 0.56)";
  ctx.save();
  ctx.font = `600 ${Math.round(22 * unit)}px ${FONT_FAMILIES.sans}`;
  const label = "Cosmicx";
  const tw = ctx.measureText(label).width;
  const totalW = 24 * unit + 10 * unit + tw;
  const startX = (w - totalW) / 2;
  drawCosmicMark(ctx, startX + 10 * unit, y, 22 * unit, col);
  ctx.fillStyle = col;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(label, startX + 30 * unit, y + 1 * unit);
  ctx.restore();
}

async function prepareRenderAssets(state, customMaskCanvas = null) {
  const coverUrl = state.coverUrl;
  const [coverImg, photoImg, palette] = await Promise.all([
    loadSafeCanvasImage(coverUrl, `${state.trackTitle}|${state.artistName}`),
    state.bgType === "photo" && state.photoUrl
      ? loadSafeCanvasImage(state.photoUrl, "custom-photo")
      : Promise.resolve(null),
    extractSafePalette(coverUrl, state.trackTitle),
  ]);

  let posterCoverImgs = [];
  if (state.mode === "poster" && Array.isArray(state.posterCards) && state.posterCards.length) {
    posterCoverImgs = await Promise.all(
      state.posterCards.map((c, idx) =>
        loadSafeCanvasImage(c?.cover || coverUrl, `${c?.title || state.trackTitle}-${idx}`)
      )
    );
  }

  let subjectCanvas = null;
  if (state.mode === "poster" && state.bgType === "photo" && photoImg && state.posterSubjectFront !== false) {
    subjectCanvas = buildCenterSubjectCanvas(photoImg, {
      sensitivity: state.subjectSensitivity ?? 50,
      customMaskCanvas,
    });
  }

  return { coverImg, photoImg, palette, posterCoverImgs, subjectCanvas, cardCanvases: [] };
}

function slugFile(str) {
  return String(str || "cosmicx")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 42) || "cosmicx";
}

export async function exportStaticPng(state, { customMaskCanvas = null } = {}) {
  const ratio = ASPECT_RATIOS[state.aspect] || ASPECT_RATIOS["9:16"];
  const canvas = document.createElement("canvas");
  canvas.width = ratio.w;
  canvas.height = ratio.h;
  const assets = await prepareRenderAssets(state, customMaskCanvas);
  renderShareFrame(canvas, state, assets, 0.15);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG export failed");
  const prefix = state.mode === "poster" ? "poster" : "lirik";
  return {
    blob,
    mime: "image/png",
    filename: `${prefix}-${slugFile(state.trackTitle)}.png`,
  };
}

export function pickSupportedVideoMime() {
  if (typeof MediaRecorder === "undefined") return null;
  const cands = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const m of cands) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {}
  }
  return null;
}

export async function exportLiveVideo(state, { fps = 30, durationSec = 4.2, onProgress, customMaskCanvas = null } = {}) {
  const mime = pickSupportedVideoMime();
  if (!mime || typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    throw new Error("Video recording not supported in this browser");
  }
  const ratio = ASPECT_RATIOS[state.aspect] || ASPECT_RATIOS["9:16"];
  const canvas = document.createElement("canvas");
  canvas.width = ratio.w;
  canvas.height = ratio.h;

  const assets = await prepareRenderAssets(state, customMaskCanvas);
  const liveState = {
    ...state,
    mode: "poster",
    animMotion: state.animMotion === "still" ? "float" : state.animMotion,
  };

  renderShareFrame(canvas, liveState, assets, 0);
  const stream = canvas.captureStream(fps);
  const chunks = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 6_000_000,
  });

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const totalMs = Math.round(durationSec * 1000);
  const donePromise = new Promise((resolve, reject) => {
    recorder.onstop = () => {
      const ext = mime.includes("mp4") ? "mp4" : "webm";
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      resolve({
        blob,
        mime: mime.split(";")[0],
        filename: `poster-live-${slugFile(state.trackTitle)}.${ext}`,
      });
    };
    recorder.onerror = (e) => reject(e?.error || new Error("Recording failed"));
  });

  recorder.start(120);
  const start = performance.now();
  await new Promise((resolve) => {
    const step = (now) => {
      const elapsed = now - start;
      const p = Math.min(1, elapsed / totalMs);
      renderShareFrame(canvas, liveState, assets, p);
      onProgress?.(Math.round(p * 95));
      if (elapsed < totalMs) {
        requestAnimationFrame(step);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(step);
  });

  recorder.stop();
  stream.getTracks().forEach((t) => t.stop());
  const out = await donePromise;
  onProgress?.(100);
  return out;
}

export async function exportLiveGif(state, { fps = 16, durationSec = 3.0, onProgress, customMaskCanvas = null } = {}) {
  const ratio = ASPECT_RATIOS[state.aspect] || ASPECT_RATIOS["9:16"];
  const w = ratio.gifW;
  const h = Math.round((ratio.h / ratio.w) * w);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  const assets = await prepareRenderAssets(state, customMaskCanvas);
  const liveState = {
    ...state,
    mode: "poster",
    animMotion: state.animMotion === "still" ? "float" : state.animMotion,
  };

  const frameCount = Math.max(12, Math.round(fps * durationSec));
  const frames = [];
  for (let i = 0; i < frameCount; i++) {
    const phase = i / frameCount;
    renderShareFrame(canvas, liveState, assets, phase);
    frames.push(ctx.getImageData(0, 0, w, h).data);
    onProgress?.(Math.round(((i + 1) / frameCount) * 80));
    if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  const blob = encodeAnimatedGif({
    width: w,
    height: h,
    frames,
    delayMs: Math.round(1000 / fps),
  });
  onProgress?.(100);
  return {
    blob,
    mime: "image/gif",
    filename: `poster-live-${slugFile(state.trackTitle)}.gif`,
  };
}

export function triggerBlobDownload({ blob, filename }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareBlobFile({ blob, filename, mime, title, text }) {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof File === "function") {
    const file = new File([blob], filename, { type: mime });
    if (!navigator.canShare || navigator.canShare({ files: [file] })) {
      await navigator.share({ title, text, files: [file] });
      return true;
    }
  }
  return false;
}
