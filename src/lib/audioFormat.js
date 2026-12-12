import { GUARANTEED_LOSSLESS } from "./losslessPolicy.js";
const textDecoder = typeof TextDecoder !== "undefined" ? new TextDecoder("latin1") : null;

function toAsciiWindow(bytes) {
  if (textDecoder) return textDecoder.decode(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

function bytesEqual(bytes, offset, sequence) {
  if (offset < 0 || offset + sequence.length > bytes.length) return false;
  for (let i = 0; i < sequence.length; i++) {
    if (bytes[offset + i] !== sequence[i]) return false;
  }
  return true;
}

function asciiAt(bytes, offset, str) {
  const seq = [];
  for (let i = 0; i < str.length; i++) seq.push(str.charCodeAt(i));
  return bytesEqual(bytes, offset, seq);
}

const SNIFF_BYTES = 8192;

const detectCache = new Map();

function identify(bytes, contentType) {
  const ascii = toAsciiWindow(bytes);

  if (asciiAt(bytes, 0, "fLaC")) {
    return { label: "FLAC", mimeType: "audio/flac", codec: "flac", container: "FLAC" };
  }
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WAVE")) {
    return { label: "WAV", mimeType: "audio/wav", codec: "pcm", container: "WAV" };
  }
  if (bytesEqual(bytes, 0, [0x1a, 0x45, 0xdf, 0xa3])) {
    if (ascii.includes("A_OPUS")) return { label: "OPUS", mimeType: "audio/webm", codec: "opus", container: "WebM" };
    if (ascii.includes("A_VORBIS")) return { label: "VORBIS", mimeType: "audio/webm", codec: "vorbis", container: "WebM" };
    return { label: "WEBM", mimeType: contentType || "audio/webm", codec: "unknown", container: "WebM" };
  }
  if (asciiAt(bytes, 0, "OggS")) {
    if (ascii.includes("OpusHead")) return { label: "OPUS", mimeType: "audio/ogg", codec: "opus", container: "Ogg" };
    if (ascii.includes("vorbis")) return { label: "VORBIS", mimeType: "audio/ogg", codec: "vorbis", container: "Ogg" };
    return { label: "OGG", mimeType: contentType || "audio/ogg", codec: "unknown", container: "Ogg" };
  }
  if (asciiAt(bytes, 4, "ftyp")) {
    return { label: "AAC", mimeType: "audio/mp4", codec: "aac", container: "MP4" };
  }
  if (asciiAt(bytes, 0, "ID3") || (bytes.length > 1 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) {
    return { label: "MP3", mimeType: "audio/mpeg", codec: "mp3", container: "MP3" };
  }
  if (contentType) {
    const short = contentType.split(";")[0].trim();
    const label = (short.split("/")[1] || short).toUpperCase();
    return { label, mimeType: short, codec: "unknown", container: "unknown" };
  }
  return null;
}

export function detectAudioFormat(url) {
  if (!url) return Promise.resolve(null);
  if (detectCache.has(url)) return detectCache.get(url);

  const promise = fetch(url, { headers: { Range: `bytes=0-${SNIFF_BYTES - 1}` } })
    .then(async (res) => {
      if (!res.ok && res.status !== 206) { detectCache.delete(url); return null; }
      const contentType = res.headers.get("content-type");
      const buf = new Uint8Array(await res.arrayBuffer());
      const result = identify(buf, contentType);
      if (!result) detectCache.delete(url);
      return result;
    })
    .catch(() => { detectCache.delete(url); return null; });

  detectCache.set(url, promise);
  return promise;
}

export function clearAudioFormatCache(url) {
  if (url) detectCache.delete(url);
  else detectCache.clear();
}

export function getPreferredAudioQuality() {
  return "high";
}
let preferredFormat = "flac";
const VALID_FORMATS = ["aac", "opus", "flac"];

export function setPreferredAudioFormat(format) {
  if (VALID_FORMATS.includes(format)) preferredFormat = format;
}

export function getPreferredAudioFormat() {
  return preferredFormat;
}

const APPLE_QUALITY_KEY = "cosmicx_apple_quality_v1";
let preferredAppleQuality = (() => {
  try {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem(APPLE_QUALITY_KEY) : null;
    return v && typeof v === "string" && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
})();
const appleQualityListeners = new Set();

export function getPreferredAppleQuality() {
  return preferredAppleQuality;
}

export function setPreferredAppleQuality(id) {
  const next = id && typeof id === "string" ? id.trim() || null : null;
  if (next === preferredAppleQuality) return;
  preferredAppleQuality = next;
  try {
    if (typeof localStorage !== "undefined") {
      if (next) localStorage.setItem(APPLE_QUALITY_KEY, next);
      else localStorage.removeItem(APPLE_QUALITY_KEY);
    }
  } catch {}
  appleQualityListeners.forEach((fn) => { try { fn(next); } catch {} });
}

export function subscribeAppleQuality(fn) {
  appleQualityListeners.add(fn);
  return () => appleQualityListeners.delete(fn);
}

export function audioFormatFromAppleQuality(entry) {
  if (!entry || typeof entry !== "object") {
    return { label: "FLAC", mimeType: "audio/flac", codec: "flac", container: "FLAC" };
  }
  const codecRaw = String(entry.codec || "").toLowerCase();
  const idRaw = String(entry.id || "").toLowerCase();
  let label = "FLAC";
  if (idRaw.includes("atmos") || codecRaw.includes("ec-3") || codecRaw.includes("ec3") || codecRaw.includes("atmos")) {
    label = "Dolby Atmos";
  } else if (codecRaw.includes("alac") || idRaw.includes("alac") || codecRaw.includes("flac")) {
    label = entry.bitDepth >= 24 && entry.sampleRate > 48000 ? "Hi-Res Lossless" : "ALAC";
  } else if (codecRaw.includes("he-aac") || idRaw.includes("heaac")) {
    label = "HE-AAC";
  } else if (codecRaw.includes("aac") || idRaw.includes("aac")) {
    label = "AAC";
  }
  return {
    label,
    mimeType: "audio/flac",
    codec: "flac",
    container: "FLAC",
    appleQuality: entry,
  };
}

function num(v) {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return typeof n === "number" && isFinite(n) && n > 0 ? n : null;
}

function normSampleRate(v) {
  const n = num(v);
  if (!n) return null;
  return n < 1000 ? Math.round(n * 1000) : Math.round(n);
}

function normBitrateKbps(v) {
  const n = num(v);
  if (!n) return null;
  return n > 20000 ? Math.round(n / 1000) : Math.round(n);
}

function normCodec(v) {
  if (!v) return null;
  const s = String(v).toLowerCase();
  if (s.includes("flac")) return "flac";
  if (s.includes("alac")) return "alac";
  if (s.includes("opus")) return "opus";
  if (s.includes("vorbis")) return "vorbis";
  if (s.includes("mp4a") || s.includes("aac")) return "aac";
  if (s.includes("mp3") || s.includes("mpeg")) return "mp3";
  if (s.includes("wav") || s.includes("pcm")) return "pcm";
  return s.trim() || null;
}

/**
 * Descriptor Dolby Atmos dari backend:
 *   { codec:"ec-3", profile:"Dolby Atmos", container:"MP4", mimeType:"audio/mp4",
 *     sampleRate:48000, channels:6, channelLayout:"5.1" }
 * Hanya diteruskan kalau bentuknya memang objek; `null` = lagu ini tidak punya master Atmos.
 */
function normAtmos(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const sampleRate = normSampleRate(v.sampleRate ?? v.sample_rate);
  const channels = num(v.channels ?? v.channelCount) || 6;
  return {
    codec: v.codec || "ec-3",
    profile: v.profile || "Dolby Atmos",
    container: v.container || "MP4",
    mimeType: v.mimeType || "audio/mp4",
    sampleRate: sampleRate || 48000,
    channels,
    channelLayout: v.channelLayout || `${channels}.1`,
  };
}

export function unifyAudioInfoFields(raw) {
  const f =
    raw && typeof raw === "object"
      ? (raw.format && typeof raw.format === "object" ? raw.format : (raw.audio && typeof raw.audio === "object" ? raw.audio : (raw.codec || raw.sampleRate || raw.sampleRateHz || raw.bitDepth || raw.bitsPerSample ? raw : null)))
      : null;
  if (!f) return null;
  const codec = normCodec(f.codec || f.codecFamily || f.format || f.extension || f.container || f.mimeType);
  const transcoded = f.transcoded === true || /transcod/i.test(String(f.source || f.origin || ""));
  const lossless = !transcoded && (f.lossless === true || codec === "flac" || codec === "alac" || codec === "pcm");
  // `atmos` bisa datang di dalam format maupun di root audio-info.
  const atmos = normAtmos(f.atmos ?? (raw && raw.atmos));
  return {
    codec,
    container: f.container || null,
    mimeType: f.mimeType || f.mime || null,
    lossless,
    transcoded,
    source: f.source || f.origin || null,
    sampleRateHz: normSampleRate(f.sampleRateHz ?? f.sampleRate ?? f.sample_rate ?? f.samplingRate),
    bitsPerSample: num(f.bitsPerSample ?? f.bitDepth ?? f.bit_depth ?? f.bits),
    channels: num(f.channels ?? f.channelCount),
    durationSec: num(f.durationSec ?? f.duration),
    bitrateKbps: normBitrateKbps(f.bitrateKbps ?? f.bitrate),
    filesizeBytes: num(f.filesizeBytes ?? f.bytes ?? f.storedBytes ?? f.size),
    filesizeIsEstimate: !!f.filesizeIsEstimate,
    itag: f.itag || null,
    sha256: f.sha256 || null,
    status: f.status || null,
    verified: f.verified === true,
    atmos,
    flac: lossless,
  };
}
export function formatBadgeText(baseLabel, f) {
  if (!f || !f.flac || !f.sampleRateHz) return baseLabel;
  const khz = String((f.sampleRateHz / 1000).toFixed(1)).replace(/\.0$/, "");
  const bits = f.bitsPerSample ? `/${f.bitsPerSample}` : "";
  return `${baseLabel} \u00b7 ${khz}k${bits}`;
}

const CODEC_NAMES = {
  flac: "FLAC", aac: "AAC", opus: "Opus", mp3: "MP3", vorbis: "Vorbis",
  alac: "ALAC", pcm: "WAV", wav: "WAV", mp4a: "AAC",
};

export function isHiResFormat(format) {
  if (!format) return false;
  return ((format.bitsPerSample || 0) >= 24) || ((format.sampleRateHz || format.sampleRate || 0) > 48000);
}

export function describeQuality(format, fallbackLabel) {
  const raw = String((format && format.codec) || fallbackLabel || "").trim();
  if (!raw && !(format && format.lossless)) return null;
  const key = raw.toLowerCase();
  const name = CODEC_NAMES[key] || (raw ? raw.toUpperCase() : "FLAC");
  const khz = format && format.sampleRateHz ? `${Number((format.sampleRateHz / 1000).toFixed(1))} kHz` : null;
  const bits = format && format.bitsPerSample ? `${format.bitsPerSample}-bit` : null;

  // Tier ketiga: Dolby Atmos. Menang atas label Lossless selama master Atmos-nya ada.
  // `lossless: false` disengaja — pill memakai flag itu sebagai gerbang render `detail`.
  const atmos = format && format.atmos;
  if (atmos) {
    const sr = Number(((atmos.sampleRate || 48000) / 1000).toFixed(1));
    const layout = atmos.channelLayout || `${atmos.channels || 6}.1`;
    return {
      main: "Dolby Atmos",
      detail: ["E-AC-3", `${sr} kHz`, layout].filter(Boolean).join(" \u00b7 "),
      lossless: false,
      hires: false,
      atmos: true,
    };
  }

  // Provider menjamin lossless: stream FLAC/ALAC selalu dilabeli lossless (flag "transcoded" dari metadata diabaikan).
  const trusted = GUARANTEED_LOSSLESS && (key === "flac" || key === "alac");
  const isLossless = trusted || (format ? !!format.lossless : (key === "flac" || key === "alac"));
  if (isLossless) {
    const hires = isHiResFormat(format);
    return {
      main: hires ? "Hi-Res Lossless" : "Lossless",
      detail: [name, khz, bits].filter(Boolean).join(" \u00b7 "),
      lossless: true,
      hires,
      atmos: false,
    };
  }
  const kbps = format && format.bitrateKbps ? `${Math.round(format.bitrateKbps)} kbps` : null;
  return {
    main: name,
    detail: (format && format.transcoded) ? "transcode" : (kbps || ""),
    lossless: false,
    hires: false,
    atmos: false,
  };
}

export function qualityDialogInfo(format, fallbackLabel, lang = "id") {
  const q = describeQuality(format, fallbackLabel);
  if (!q) return null;
  const raw = String((format && format.codec) || fallbackLabel || "").trim().toLowerCase();
  const codec = CODEC_NAMES[raw] || (raw ? raw.toUpperCase() : "FLAC");
  const decimal = (n) => { const s = String(Number(n.toFixed(1))); return lang === "en" ? s : s.replace(".", ","); };
  const parts = [];
  if (q.atmos) {
    const at = format.atmos;
    const sr = decimal((at.sampleRate || 48000) / 1000);
    return {
      title: "Dolby Atmos",
      line: ["E-AC-3", `${sr} kHz`, at.channelLayout || `${at.channels || 6}.1`].filter(Boolean).join(" "),
      lossless: false,
      hires: false,
      atmos: true,
    };
  }
  if (q.lossless) {
    if (format && format.bitsPerSample) parts.push(`${format.bitsPerSample} bit`);
    if (format && format.sampleRateHz) parts.push(`${decimal(format.sampleRateHz / 1000)} kHz`);
    const head = parts.join("/");
    const hires = isHiResFormat(format);
    return { title: hires ? "Hi-Res Lossless" : "Lossless", line: [head, codec].filter(Boolean).join(" "), lossless: true, hires };
  }
  const kbps = resolveBitrateKbps(format);
  return { title: q.main, line: kbps ? `${kbps} kbps` : "", lossless: false, hires: false };
}

export function resolveBitrateKbps(format) {
  if (!format) return null;
  if (format.bitrateKbps) return Math.round(format.bitrateKbps);
  if (format.filesizeBytes && format.durationSec) {
    const kbps = (format.filesizeBytes * 8) / format.durationSec / 1000;
    return kbps > 0 && isFinite(kbps) ? Math.round(kbps) : null;
  }
  return null;
}

export function isAudioInfoSettled(raw) {
  const f = unifyAudioInfoFields(raw && raw !== "unavailable" ? raw : null);
  if (!f) return false;
  if (f.lossless) {
    if (f.status === "preparing" || f.status === "running") return false;
    return !!(f.sampleRateHz && f.bitsPerSample);
  }
  return true;
}
export function audioLabelFromInfo(info) {
  const f = unifyAudioInfoFields(info);
  if (!f) return null;
  const key = f.codec;
  if (key && CODEC_NAMES[key]) return CODEC_NAMES[key].toUpperCase();
  const fallback = key || f.container;
  return fallback ? String(fallback).toUpperCase() : null;
}

const LOSSLESS_CODECS = new Set(["flac", "alac", "pcm"]);

// Peta nilai `format` dari warmStream -> objek audioFormat. null = tidak dikenal (jangan menebak).
export function audioFormatFromServed(served) {
  const s = String(served || "").toLowerCase();
  if (s === "flac") return { label: "FLAC", mimeType: "audio/flac", codec: "flac", container: "FLAC" };
  if (s === "webm" || s === "opus") return { label: "Opus", mimeType: "audio/webm", codec: "opus", container: "WEBM" };
  if (s === "m4a" || s === "aac" || s === "mp4") return { label: "AAC", mimeType: "audio/mp4", codec: "aac", container: "MP4" };
  if (s === "mp3") return { label: "MP3", mimeType: "audio/mpeg", codec: "mp3", container: "MP3" };
  return null;
}

// Parameter `format` yang dikenal endpoint audio-info (null = pakai preferensi).
export function servedInfoFormat(codec) {
  const c = normCodec(codec);
  return c === "opus" || c === "aac" || c === "flac" ? c : null;
}

// Samakan info dari audio-info (yang bisa saja "rencana" FLAC) dengan format yang BENAR-BENAR diputar.
// Kalau codec-nya beda (mis. minta lossless tapi fallback ke Opus), info rencana dibuang.
export function reconcileFormat(format, served) {
  if (!served) return format;
  const codec = normCodec(served.codec || served.label);
  if (!codec) return null;
  if (format && format.codec === codec) return format;
  const lossless = LOSSLESS_CODECS.has(codec);
  return {
    codec,
    container: served.container || null,
    mimeType: served.mimeType || null,
    lossless,
    transcoded: false,
    source: null,
    sampleRateHz: null,
    bitsPerSample: null,
    channels: null,
    durationSec: null,
    bitrateKbps: null,
    filesizeBytes: null,
    filesizeIsEstimate: false,
    itag: null,
    sha256: null,
    status: null,
    verified: false,
    flac: lossless,
  };
}
