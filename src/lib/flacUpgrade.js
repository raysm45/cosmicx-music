import React, { useCallback, useEffect, useState } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { Api } from "./api.js";
import {
  clearAudioFormatCache,
  isHiResFormat,
  unifyAudioInfoFields,
} from "./audioFormat.js";
import { qualityKeys, rememberQuality } from "./qualityMemory.js";
import "../styles/hires-upgrade.css";

export const YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const POLL_INTERVAL_MS = 1500;
const MAX_POLL_ATTEMPTS = 120; // ~3 menit batas klien

let qobuzDisabled = false;
const jobs = new Map(); // videoId -> jobState
const listeners = new Set();

function notifyAll() {
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  });
}

function subscribeUpgrade(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isQobuzDisabled() {
  return qobuzDisabled;
}

export function setQobuzDisabled(val = true) {
  const next = !!val;
  if (qobuzDisabled === next) return;
  qobuzDisabled = next;
  notifyAll();
}

export function extractArtistName(track) {
  if (!track) return "";
  if (typeof track.artist === "string") return track.artist.trim();
  if (track.artist && typeof track.artist.name === "string") return track.artist.name.trim();
  if (Array.isArray(track.artists) && track.artists[0]) {
    const first = track.artists[0];
    return (typeof first === "string" ? first : first?.name || "").trim();
  }
  return "";
}

export function directVideoId(track) {
  if (!track) return null;
  if (track.videoId && YT_ID_RE.test(String(track.videoId))) return String(track.videoId);
  if (track.id && YT_ID_RE.test(String(track.id))) return String(track.id);
  return null;
}

export async function resolveTrackUpgradeTarget(track) {
  if (!track || track.source === "local") return null;
  const title = String(track.title || "").trim();
  const artist = extractArtistName(track);
  let videoId = directVideoId(track);

  if (!videoId && title) {
    try {
      const hit = await Api.resolveTrack({
        title,
        artist,
        album: track.album?.title,
        duration: track.duration,
      });
      if (hit?.videoId && YT_ID_RE.test(String(hit.videoId))) {
        videoId = String(hit.videoId);
      }
    } catch {
      videoId = null;
    }
  }

  if (!videoId && title) {
    try {
      const hits = await Api.search(`${title} ${artist}`.trim());
      const candidate = hits?.[0]?.videoId;
      if (candidate && YT_ID_RE.test(String(candidate))) {
        videoId = String(candidate);
      }
    } catch {
      videoId = null;
    }
  }

  if (!videoId || !title || !artist) return null;
  return { videoId, title, artist };
}

export function formatSampleRateKhz(sampleRate) {
  if (!sampleRate || !Number.isFinite(Number(sampleRate))) return null;
  return Math.round(Number(sampleRate) / 100) / 10;
}

export function isEligibleForUpgrade(flacFormat) {
  if (qobuzDisabled) return false;
  if (!flacFormat || flacFormat.lossless !== true) return false;
  return !isHiResFormat(flacFormat);
}

export function mapUpgradeError(code, fallbackMessage = "", lang = "id") {
  const en = lang === "en";
  switch (code) {
    case "QOBUZ_DISABLED":
      return {
        code,
        disableFeature: true,
        canRetry: false,
        message: en ? "Hi-Res upgrade is currently disabled" : "Fitur upgrade Hi-Res sedang dimatikan",
      };
    case "QOBUZ_NOMATCH":
      return {
        code,
        disableFeature: false,
        canRetry: false,
        message: en
          ? "No higher-quality version is available for this song yet"
          : "Belum tersedia versi lebih tinggi untuk lagu ini",
      };
    case "QOBUZ_NOLOSSLESS":
      return {
        code,
        disableFeature: false,
        canRetry: false,
        message: en
          ? "No higher lossless version is available yet"
          : "Belum tersedia versi lossless lebih tinggi",
      };
    case "TOKEN_UNAVAILABLE":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en
          ? "Source session is temporarily unavailable — please try again"
          : "Sesi sumber sedang kosong — silakan coba lagi",
      };
    case "TOKEN_EXPIRED":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en
          ? "Source session expired — please try again"
          : "Sesi sumber kedaluwarsa — silakan coba lagi",
      };
    case "UPGRADE_TIMEOUT":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en
          ? "Upgrade timed out — please try again"
          : "Upgrade melewati batas waktu — silakan coba lagi",
      };
    case "CLIENT_TIMEOUT":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en ? "Upgrade took too long — try again" : "Upgrade terlalu lama — coba lagi",
      };
    case "BAD_FLAC":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en
          ? "Downloaded audio file was corrupted — please try again"
          : "Hasil unduhan rusak — silakan coba lagi",
      };
    case "QOBUZ_NETWORK":
    case "QOBUZ_HTTP":
      return {
        code,
        disableFeature: false,
        canRetry: true,
        message: en
          ? "Network error reaching Hi-Res source — please try again"
          : "Gangguan jaringan ke sumber — silakan coba lagi",
      };
    case "BAD_ID":
    case "NO_METADATA":
      return {
        code,
        disableFeature: false,
        canRetry: false,
        message: en
          ? "Song metadata is incomplete for Hi-Res upgrade"
          : "Metadata atau ID lagu tidak valid untuk upgrade",
      };
    default:
      return {
        code: code || "UNKNOWN",
        disableFeature: false,
        canRetry: true,
        message: fallbackMessage || (en ? "Upgrade failed" : "Upgrade gagal"),
      };
  }
}

export function buildUpgradeResultMessage(result, lang = "id") {
  const en = lang === "en";
  if (result?.upgraded) {
    const a = result.after || {};
    const bits = a.bitsPerSample || 24;
    const khz = formatSampleRateKhz(a.sampleRate);
    const spec = khz ? `${bits} bit/${khz} kHz` : `${bits} bit`;
    return en
      ? `Hi-Res ready: ${spec} — replay to listen.`
      : `Hi-Res siap: ${spec} — putar ulang untuk mendengar.`;
  }
  const reason = result?.reason || "";
  if (reason === "sudah-hi-res") {
    return en ? "This song is already Hi-Res" : "Lagu ini sudah Hi-Res";
  }
  if (reason === "tidak-lebih-baik") {
    return en ? "Already at the highest available quality" : "Sudah kualitas tertinggi yang tersedia";
  }
  return en ? "No quality upgrade available" : "Tidak ada peningkatan kualitas";
}

function setJob(videoId, patch) {
  const prev = jobs.get(videoId) || { status: "idle" };
  const next = { ...prev, ...patch };
  jobs.set(videoId, next);
  notifyAll();
  return next;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function refreshTrackAudioInfo(track, videoId) {
  try {
    const freshRaw = await Api.flacAudioInfo(videoId);
    const freshFormat = unifyAudioInfoFields(
      freshRaw && freshRaw !== "unavailable" ? freshRaw : null
    );
    if (freshFormat && freshFormat.lossless && freshFormat.sampleRateHz && freshFormat.bitsPerSample) {
      rememberQuality(qualityKeys(track, videoId), freshFormat);
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("cosmicx:audio-info-updated", {
          detail: { videoId, raw: freshRaw, format: freshFormat },
        })
      );
    }
    return freshFormat;
  } catch {
    return null;
  }
}

export async function runFlacUpgrade(track, { lang = "id" } = {}) {
  if (qobuzDisabled) {
    return { status: "error", code: "QOBUZ_DISABLED", canRetry: false, message: "" };
  }

  const target = await resolveTrackUpgradeTarget(track);
  if (!target) {
    const mapped = mapUpgradeError("NO_METADATA", "", lang);
    return { status: "error", ...mapped };
  }

  const { videoId, title, artist } = target;
  const existing = jobs.get(videoId);
  if (existing && existing.status === "running" && existing.promise) {
    return existing.promise;
  }

  const promise = (async () => {
    setJob(videoId, {
      status: "running",
      upgraded: false,
      needsReplay: false,
      canRetry: false,
      code: null,
      message: "",
      after: null,
      reason: null,
    });

    try {
      await Api.startFlacUpgrade({ videoId, title, artist });
    } catch (err) {
      if (err?.status === 503 || err?.code === "QOBUZ_DISABLED") {
        setQobuzDisabled(true);
        const mapped = mapUpgradeError("QOBUZ_DISABLED", err?.message, lang);
        return setJob(videoId, { status: "error", ...mapped, promise: null });
      }
      const code = err?.code || (err?.status === 400 ? "BAD_ID" : "QOBUZ_NETWORK");
      const mapped = mapUpgradeError(code, err?.message, lang);
      return setJob(videoId, { status: "error", ...mapped, promise: null });
    }

    for (let i = 0; i < MAX_POLL_ATTEMPTS; i++) {
      await sleep(POLL_INTERVAL_MS);
      let st;
      try {
        st = await Api.flacUpgradeStatus(videoId);
      } catch (err) {
        if (err?.status === 503 || err?.code === "QOBUZ_DISABLED") {
          setQobuzDisabled(true);
          const mapped = mapUpgradeError("QOBUZ_DISABLED", err?.message, lang);
          return setJob(videoId, { status: "error", ...mapped, promise: null });
        }
        continue;
      }

      if (!st || st.status === "running" || st.status === "idle") {
        continue;
      }

      if (st.status === "done") {
        const result = st.result || {};
        if (result.upgraded) {
          Api.invalidateStreamTicket(videoId);
          clearAudioFormatCache();
          await refreshTrackAudioInfo(track, videoId);
          return setJob(videoId, {
            status: "upgraded",
            upgraded: true,
            needsReplay: true,
            after: result.after || null,
            reason: null,
            code: null,
            canRetry: false,
            message: buildUpgradeResultMessage(result, lang),
            promise: null,
          });
        }

        if (result.reason === "sudah-hi-res") {
          await refreshTrackAudioInfo(track, videoId);
        }
        return setJob(videoId, {
          status: "no_upgrade",
          upgraded: false,
          needsReplay: false,
          reason: result.reason || "",
          code: null,
          canRetry: false,
          message: buildUpgradeResultMessage(result, lang),
          promise: null,
        });
      }

      if (st.status === "error") {
        const code = st.error?.code || "";
        if (code === "QOBUZ_DISABLED") setQobuzDisabled(true);
        const mapped = mapUpgradeError(code, st.error?.message, lang);
        return setJob(videoId, { status: "error", ...mapped, promise: null });
      }
    }

    const timeoutMapped = mapUpgradeError("CLIENT_TIMEOUT", "", lang);
    return setJob(videoId, { status: "error", ...timeoutMapped, promise: null });
  })();

  setJob(videoId, { promise });
  return promise;
}

export function clearUpgradeReplayFlag(videoId) {
  if (!videoId) return;
  const cur = jobs.get(videoId);
  if (cur && cur.needsReplay) {
    setJob(videoId, { needsReplay: false });
  }
}

export function useFlacUpgrade(track, lang = "id") {
  const [resolvedId, setResolvedId] = useState(() => directVideoId(track));
  const [flacFormat, setFlacFormat] = useState(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [, setTick] = useState(0);

  const trackKey = track ? `${track.videoId || ""}|${track.id || ""}|${track.title || ""}` : "";

  useEffect(() => subscribeUpgrade(() => setTick((n) => n + 1)), []);

  useEffect(() => {
    let alive = true;
    const direct = directVideoId(track);
    setResolvedId(direct);
    setFlacFormat(null);

    if (!track || track.source === "local") {
      setLoadingInfo(false);
      return undefined;
    }

    setLoadingInfo(true);
    (async () => {
      let vid = direct;
      if (!vid) {
        const target = await resolveTrackUpgradeTarget(track);
        vid = target?.videoId || null;
      }
      if (!alive) return;
      setResolvedId(vid);
      if (!vid) {
        setLoadingInfo(false);
        return;
      }
      try {
        const raw = await Api.flacAudioInfo(vid);
        if (!alive) return;
        const unified = unifyAudioInfoFields(raw && raw !== "unavailable" ? raw : null);
        setFlacFormat(unified);
      } catch {
        if (alive) setFlacFormat(null);
      } finally {
        if (alive) setLoadingInfo(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [trackKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!resolvedId) return undefined;
    const onUpdated = (e) => {
      if (e?.detail?.videoId !== resolvedId) return;
      const unified =
        e.detail.format ||
        unifyAudioInfoFields(e.detail.raw && e.detail.raw !== "unavailable" ? e.detail.raw : null);
      if (unified) setFlacFormat(unified);
    };
    window.addEventListener("cosmicx:audio-info-updated", onUpdated);
    return () => window.removeEventListener("cosmicx:audio-info-updated", onUpdated);
  }, [resolvedId]);

  const job = resolvedId ? jobs.get(resolvedId) || { status: "idle" } : { status: "idle" };
  const isHiRes = isHiResFormat(flacFormat);
  const eligible = !qobuzDisabled && !!resolvedId && isEligibleForUpgrade(flacFormat);

  const start = useCallback(
    () => runFlacUpgrade(track, { lang }),
    [track, lang]
  );
  const markReplayed = useCallback(() => {
    if (resolvedId) clearUpgradeReplayFlag(resolvedId);
  }, [resolvedId]);

  return {
    videoId: resolvedId,
    disabled: qobuzDisabled,
    loadingInfo,
    flacFormat,
    isHiRes,
    eligible,
    status: job.status || "idle",
    upgraded: !!job.upgraded,
    needsReplay: !!job.needsReplay,
    canRetry: !!job.canRetry,
    code: job.code || null,
    message: job.message || "",
    after: job.after || null,
    reason: job.reason || null,
    start,
    markReplayed,
  };
}

export function HiResUpgradeControl({ track, tx, onReplay, variant = "dialog" }) {
  const lang = tx && tx("id", "en") === "en" ? "en" : "id";
  const up = useFlacUpgrade(track, lang);

  if (!track || track.source === "local" || up.disabled) return null;

  const showRunning = up.status === "running";
  const showUpgraded = up.status === "upgraded";
  const showNoUpgrade = up.status === "no_upgrade";
  const showError = up.status === "error";
  const showButton = !showRunning && !showUpgraded && !showNoUpgrade && !showError && up.eligible;

  if (!showRunning && !showUpgraded && !showNoUpgrade && !showError && !showButton) {
    return null;
  }

  const labelIdle = tx ? tx("Upgrade ke Hi-Res", "Upgrade to Hi-Res") : "Upgrade ke Hi-Res";
  const labelRunning = tx ? tx("Menyiapkan Hi-Res\u2026", "Preparing Hi-Res\u2026") : "Menyiapkan Hi-Res\u2026";
  const labelRetry = tx ? tx("Coba lagi", "Try again") : "Coba lagi";
  const labelReplay = tx ? tx("Putar ulang", "Replay") : "Putar ulang";

  const e = React.createElement;

  let body = null;
  if (showRunning) {
    body = e(
      "button",
      { type: "button", className: "cx-hru-btn", disabled: true },
      e("span", { className: "cx-hru-spin", "aria-hidden": "true" }),
      e("span", null, labelRunning)
    );
  } else if (showButton) {
    body = e(
      "button",
      {
        type: "button",
        className: "cx-hru-btn",
        onClick: () => {
          up.start();
        },
      },
      e(Sparkles, { "aria-hidden": "true" }),
      e("span", null, labelIdle)
    );
  } else if (showUpgraded) {
    body = e(
      "div",
      { className: "cx-hru-status", role: "status" },
      e("p", { className: "cx-hru-msg is-success" }, up.message),
      up.needsReplay && onReplay
        ? e(
            "button",
            {
              type: "button",
              className: "cx-hru-subbtn",
              onClick: () => {
                up.markReplayed();
                onReplay();
              },
            },
            e(RotateCcw, { "aria-hidden": "true" }),
            e("span", null, labelReplay)
          )
        : null
    );
  } else if (showNoUpgrade) {
    body = e(
      "div",
      { className: "cx-hru-status", role: "status" },
      e("p", { className: "cx-hru-msg is-muted" }, up.message)
    );
  } else if (showError) {
    body = e(
      "div",
      { className: "cx-hru-status", role: "status" },
      e("p", { className: "cx-hru-msg is-error" }, up.message),
      up.canRetry
        ? e(
            "button",
            {
              type: "button",
              className: "cx-hru-subbtn",
              onClick: () => {
                up.start();
              },
            },
            e(RotateCcw, { "aria-hidden": "true" }),
            e("span", null, labelRetry)
          )
        : null
    );
  }

  return e("div", { className: `cx-hru is-${variant}` }, body);
}
