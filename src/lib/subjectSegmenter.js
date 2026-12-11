// src/lib/subjectSegmenter.js
// Language: JavaScript / Client-side neural subject segmentation (MediaPipe Selfie Multiclass) with dual-model GrabCut-style fallback.

const MEDIAPIPE_BUNDLE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
const MEDIAPIPE_WASM_DIR = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const SELFIE_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite";

let segmenterPromise = null;
const confCache = new WeakMap();

async function getMediaPipeSegmenter() {
  if (segmenterPromise) return segmenterPromise;
  segmenterPromise = (async () => {
    const vision = await import(/* @vite-ignore */ MEDIAPIPE_BUNDLE_URL);
    const { FilesetResolver, ImageSegmenter } = vision;
    const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_DIR);
    try {
      return await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: SELFIE_MODEL_URL,
          delegate: "GPU",
        },
        runningMode: "IMAGE",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    } catch {
      return await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: SELFIE_MODEL_URL,
          delegate: "CPU",
        },
        runningMode: "IMAGE",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    }
  })().catch(() => {
    segmenterPromise = null;
    return null;
  });
  return segmenterPromise;
}

/**
 * Dual-model Foreground-vs-Background heuristic fallback for non-person objects or offline use.
 */
function computeHeuristicConfidenceMap(photoImg) {
  const iw = photoImg.naturalWidth || photoImg.width || 0;
  const ih = photoImg.naturalHeight || photoImg.height || 0;
  const maxWork = 220;
  const scale = Math.min(1, maxWork / Math.max(iw, ih));
  const mw = Math.max(32, Math.round(iw * scale));
  const mh = Math.max(32, Math.round(ih * scale));

  const work = document.createElement("canvas");
  work.width = mw;
  work.height = mh;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(photoImg, 0, 0, mw, mh);
  const rgba = ctx.getImageData(0, 0, mw, mh).data;

  const N = mw * mh;
  const c0 = new Float32Array(N);
  const c1 = new Float32Array(N);
  const c2 = new Float32Array(N);
  for (let i = 0, p = 0; i < N; i++, p += 4) {
    const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
    c0[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    c1[i] = (b - c0[i]) * 0.565 + 128;
    c2[i] = (r - c0[i]) * 0.713 + 128;
  }

  const clusterColors = (samples, kMax) => {
    const K = Math.min(kMax, Math.max(1, samples.length));
    const centers = [samples[0] ? samples[0].slice() : [128, 128, 128]];
    for (let k = 1; k < K; k++) {
      let bestIdx = 0;
      let bestD = -1;
      for (let s = 0; s < samples.length; s += 2) {
        const sp = samples[s];
        let minD = Infinity;
        for (let j = 0; j < centers.length; j++) {
          const d0 = sp[0] - centers[j][0];
          const d1 = sp[1] - centers[j][1];
          const d2 = sp[2] - centers[j][2];
          const d = d0 * d0 * 0.7 + d1 * d1 * 1.45 + d2 * d2 * 1.45;
          if (d < minD) minD = d;
        }
        if (minD > bestD) { bestD = minD; bestIdx = s; }
      }
      centers.push(samples[bestIdx].slice());
    }
    for (let iter = 0; iter < 3; iter++) {
      const s0 = new Float64Array(K), s1 = new Float64Array(K), s2 = new Float64Array(K);
      const cnt = new Uint32Array(K);
      for (let s = 0; s < samples.length; s++) {
        const sp = samples[s];
        let best = 0, bestD = Infinity;
        for (let j = 0; j < K; j++) {
          const d0 = sp[0] - centers[j][0];
          const d1 = sp[1] - centers[j][1];
          const d2 = sp[2] - centers[j][2];
          const d = d0 * d0 * 0.7 + d1 * d1 * 1.45 + d2 * d2 * 1.45;
          if (d < bestD) { bestD = d; best = j; }
        }
        s0[best] += sp[0]; s1[best] += sp[1]; s2[best] += sp[2]; cnt[best]++;
      }
      for (let j = 0; j < K; j++) {
        if (cnt[j] > 0) {
          centers[j][0] = s0[j] / cnt[j];
          centers[j][1] = s1[j] / cnt[j];
          centers[j][2] = s2[j] / cnt[j];
        }
      }
    }
    return centers;
  };

  const bgSamples = [];
  const fgSamples = [];
  for (let y = 0; y < mh; y++) {
    const ry = y / mh;
    for (let x = 0; x < mw; x++) {
      const rx = x / mw;
      if ((x + y) % 2 !== 0) continue;
      const idx = y * mw + x;
      const isEdge = rx < 0.14 || rx > 0.86 || (ry < 0.08 && (rx < 0.25 || rx > 0.75));
      const isCore = rx > 0.36 && rx < 0.64 && ry > 0.28 && ry < 0.84;
      if (isEdge) bgSamples.push([c0[idx], c1[idx], c2[idx]]);
      else if (isCore) fgSamples.push([c0[idx], c1[idx], c2[idx]]);
    }
  }

  const bgCenters = clusterColors(bgSamples, 10);
  // Filter fgSamples to prioritize colors distinct from background edges
  const distinctFg = fgSamples.filter((sp) => {
    let minD = Infinity;
    for (let j = 0; j < bgCenters.length; j++) {
      const d0 = sp[0] - bgCenters[j][0];
      const d1 = sp[1] - bgCenters[j][1];
      const d2 = sp[2] - bgCenters[j][2];
      const d = Math.sqrt(d0 * d0 * 0.7 + d1 * d1 * 1.45 + d2 * d2 * 1.45);
      if (d < minD) minD = d;
    }
    return minD > 16;
  });
  const fgCenters = clusterColors(distinctFg.length >= 20 ? distinctFg : fgSamples, 8);

  const rawConf = new Float32Array(N);
  for (let y = 0; y < mh; y++) {
    const ry = y / mh;
    for (let x = 0; x < mw; x++) {
      const rx = x / mw;
      const idx = y * mw + x;
      const v0 = c0[idx], v1 = c1[idx], v2 = c2[idx];

      let dBg = Infinity;
      for (let j = 0; j < bgCenters.length; j++) {
        const a0 = v0 - bgCenters[j][0], a1 = v1 - bgCenters[j][1], a2 = v2 - bgCenters[j][2];
        const d = a0 * a0 * 0.7 + a1 * a1 * 1.45 + a2 * a2 * 1.45;
        if (d < dBg) dBg = d;
      }
      let dFg = Infinity;
      for (let j = 0; j < fgCenters.length; j++) {
        const a0 = v0 - fgCenters[j][0], a1 = v1 - fgCenters[j][1], a2 = v2 - fgCenters[j][2];
        const d = a0 * a0 * 0.7 + a1 * a1 * 1.45 + a2 * a2 * 1.45;
        if (d < dFg) dFg = d;
      }
      dBg = Math.sqrt(dBg);
      dFg = Math.sqrt(dFg);

      const colorProb = dBg / (dBg + dFg + 1e-4);
      // Center-subject vertical ellipse prior
      const ex = (rx - 0.5) / 0.34;
      const ey = (ry - 0.56) / 0.44;
      const spatial = Math.exp(-0.5 * (ex * ex + ey * ey));
      const edgeFade = (rx < 0.08 || rx > 0.92 || ry < 0.05) ? 0 : 1;
      rawConf[idx] = Math.max(0, Math.min(1, (colorProb * 0.72 + spatial * 0.38 - 0.14) * edgeFade));
    }
  }

  // Edge-aware 3x3 bilateral smoothing (2 passes)
  let src = rawConf;
  let dst = new Float32Array(N);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < mh - 1; y++) {
      for (let x = 1; x < mw - 1; x++) {
        const idx = y * mw + x;
        const v0 = c0[idx], v1 = c1[idx], v2 = c2[idx];
        let wSum = 0;
        let valSum = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const nIdx = (y + oy) * mw + (x + ox);
            const dc = (c0[nIdx] - v0) ** 2 + (c1[nIdx] - v1) ** 2 + (c2[nIdx] - v2) ** 2;
            const w = Math.exp(-dc / 900);
            wSum += w;
            valSum += src[nIdx] * w;
          }
        }
        dst[idx] = wSum > 0 ? valSum / wSum : src[idx];
      }
    }
    const tmp = src; src = dst; dst = tmp;
  }

  return { width: mw, height: mh, conf: src, source: "heuristic" };
}

/**
 * Computes and caches a foreground confidence map [0..1] for `photoImg`.
 * Uses MediaPipe Selfie Multiclass neural segmentation first, falling back to dual-model object cutout.
 */
export async function computeSubjectConfidenceMap(photoImg) {
  if (!photoImg) return null;
  if (confCache.has(photoImg)) return confCache.get(photoImg);

  const iw = photoImg.naturalWidth || photoImg.width || 0;
  const ih = photoImg.naturalHeight || photoImg.height || 0;
  if (!iw || !ih) return null;

  // If image already has transparent pixels (e.g. user uploaded a PNG cutout), preserve alpha directly
  const probe = document.createElement("canvas");
  probe.width = Math.min(64, iw);
  probe.height = Math.min(64, ih);
  const pctx = probe.getContext("2d", { willReadFrequently: true });
  pctx.drawImage(photoImg, 0, 0, probe.width, probe.height);
  const pdata = pctx.getImageData(0, 0, probe.width, probe.height).data;
  let transparentCount = 0;
  for (let i = 3; i < pdata.length; i += 4) {
    if (pdata[i] < 235) transparentCount++;
  }
  if (transparentCount > (pdata.length / 4) * 0.08) {
    const out = { width: iw, height: ih, conf: null, preCutAlpha: true, source: "alpha" };
    confCache.set(photoImg, out);
    return out;
  }

  // Try MediaPipe neural person/foreground segmentation
  try {
    const seg = await getMediaPipeSegmenter();
    if (seg) {
      // Scale input to <= 512px for crisp, fast segmentation
      const maxIn = 512;
      const sc = Math.min(1, maxIn / Math.max(iw, ih));
      const inCanvas = document.createElement("canvas");
      inCanvas.width = Math.max(32, Math.round(iw * sc));
      inCanvas.height = Math.max(32, Math.round(ih * sc));
      inCanvas.getContext("2d").drawImage(photoImg, 0, 0, inCanvas.width, inCanvas.height);

      const result = seg.segment(inCanvas);
      const masks = result?.confidenceMasks;
      if (masks && masks.length > 0) {
        const bgMask = masks[0]; // class 0 = background
        const w = bgMask.width;
        const h = bgMask.height;
        const bgRaw = bgMask.getAsFloat32Array();
        const conf = new Float32Array(w * h);
        let fgPixels = 0;
        for (let i = 0; i < conf.length; i++) {
          const fg = Math.max(0, Math.min(1, 1 - bgRaw[i]));
          conf[i] = fg;
          if (fg > 0.45) fgPixels++;
        }
        try { result.close?.(); } catch {}

        // Use ML mask whenever a person/subject is clearly detected (>= 2.2% of frame)
        if (fgPixels >= conf.length * 0.022) {
          const out = { width: w, height: h, conf, source: "ml" };
          confCache.set(photoImg, out);
          return out;
        }
      }
      try { result?.close?.(); } catch {}
    }
  } catch {}

  const fallback = computeHeuristicConfidenceMap(photoImg);
  confCache.set(photoImg, fallback);
  return fallback;
}

/**
 * Renders a crisp feathered foreground subject canvas from a cached confidence map + sensitivity + optional manual brush mask.
 * Higher `sensitivity` (0..100) keeps MORE foreground subject; lower tightens the mask.
 */
export function renderSubjectFromConfidence(photoImg, confMap, { sensitivity = 50, customMaskCanvas = null } = {}) {
  if (!photoImg || !confMap) return null;
  const iw = photoImg.naturalWidth || photoImg.width || 0;
  const ih = photoImg.naturalHeight || photoImg.height || 0;
  if (!iw || !ih) return null;

  const outMax = 1080;
  const outScale = Math.min(1, outMax / Math.max(iw, ih));
  const ow = Math.max(1, Math.round(iw * outScale));
  const oh = Math.max(1, Math.round(ih * outScale));

  if (confMap.preCutAlpha && !customMaskCanvas) {
    const out = document.createElement("canvas");
    out.width = ow;
    out.height = oh;
    out.getContext("2d").drawImage(photoImg, 0, 0, ow, oh);
    return out;
  }

  const { width: mw, height: mh, conf } = confMap;
  if (!conf) return null;

  const sens = Math.max(0, Math.min(100, sensitivity));
  // Intuitive direction: sensitivity 50 -> threshold 0.50; higher sensitivity -> lower threshold (more subject kept!)
  const thresh = 0.86 - (sens / 100) * 0.72;
  const edgeSoft = 0.14;

  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = mw;
  maskCanvas.height = mh;
  const mctx = maskCanvas.getContext("2d", { willReadFrequently: true });
  const maskImg = mctx.createImageData(mw, mh);
  const md = maskImg.data;

  for (let i = 0, p = 0; i < conf.length; i++, p += 4) {
    const c = conf[i];
    let a;
    if (c <= thresh - edgeSoft) a = 0;
    else if (c >= thresh + edgeSoft) a = 255;
    else {
      const t = (c - (thresh - edgeSoft)) / (edgeSoft * 2);
      // Smoothstep for natural feathered edges
      a = Math.round((t * t * (3 - 2 * t)) * 255);
    }
    md[p] = 255;
    md[p + 1] = 255;
    md[p + 2] = 255;
    md[p + 3] = a;
  }
  mctx.putImageData(maskImg, 0, 0);

  if (customMaskCanvas) {
    const tmp = document.createElement("canvas");
    tmp.width = mw;
    tmp.height = mh;
    const tctx = tmp.getContext("2d", { willReadFrequently: true });
    tctx.drawImage(customMaskCanvas, 0, 0, mw, mh);
    const bdata = tctx.getImageData(0, 0, mw, mh).data;
    const cur = mctx.getImageData(0, 0, mw, mh);
    for (let p = 0; p < cur.data.length; p += 4) {
      if (bdata[p + 3] > 20) {
        cur.data[p + 3] = bdata[p + 1] > 128 ? 255 : 0;
      }
    }
    mctx.putImageData(cur, 0, 0);
  }

  const out = document.createElement("canvas");
  out.width = ow;
  out.height = oh;
  const octx = out.getContext("2d");

  octx.save();
  octx.filter = "blur(1.4px)";
  octx.drawImage(maskCanvas, 0, 0, ow, oh);
  octx.restore();

  octx.globalCompositeOperation = "source-in";
  octx.drawImage(photoImg, 0, 0, ow, oh);
  octx.globalCompositeOperation = "source-over";
  return out;
}
