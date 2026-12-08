import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Check, X, Gem, Disc3, Music2, FileAudio, Sparkles, RotateCcw } from "lucide-react";
import { Api } from "./lib/api.js";
import { getRememberedQuality } from "./lib/qualityMemory.js";
import { formatSampleRateKhz, useFlacUpgrade } from "./lib/flacUpgrade.js";
import { LosslessBadge } from "./LosslessBadge.jsx";
import { losslessKindForTrack } from "./lib/losslessPolicy.js";
import { usePlayer, useUI } from "./context.jsx";
import { SmartCover } from "./lib/brand.jsx";
import "./styles/download-sheet.css";

const OPEN_EVENT = "cosmicx:download-track";
const LAST_KEY = "cosmicx.download.format";

export function openDownload(track) {
  if (typeof window === "undefined" || !track) return;
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { track } }));
}

export const DOWNLOAD_OPTIONS = [
  {
    id: "flac", format: "flac", Icon: Gem, badge: null,
    title: ["FLAC", "FLAC"],
    sub: ["Lossless asli, tanpa kompresi lossy", "True lossless, no lossy compression"],
  },
  {
    id: "aac", format: "aac", Icon: Disc3, badge: null,
    title: ["AAC", "AAC"],
    sub: ["M4A \u00b7 kecil & kompatibel", "M4A \u00b7 small & compatible"],
  },
  {
    id: "opus", format: "opus", Icon: FileAudio, badge: null,
    title: ["Opus", "Opus"],
    sub: ["WebM \u00b7 efisien", "WebM \u00b7 efficient"],
  },
  {
    id: "mp3", format: "mp3", Icon: Music2, badge: null,
    title: ["MP3", "MP3"],
    sub: ["Dibuka di semua perangkat & pemutar", "Plays on every device & player"],
  },
];

function readLast() {
  try { return window.localStorage.getItem(LAST_KEY) || ""; } catch { return ""; }
}
function writeLast(v) {
  try { window.localStorage.setItem(LAST_KEY, v); } catch {}
}

export function DownloadSheetHost() {
  const [track, setTrack] = useState(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState("");
  const closeTimer = useRef(0);
  const { settings, pushToast } = useUI();
  const { currentTrack } = usePlayer();
  const en = settings.language === "en";
  const lang = en ? "en" : "id";
  const tx = useCallback((id, enText) => (en ? enText : id), [en]);
  const upgrade = useFlacUpgrade(track, lang);

  const close = useCallback(() => {
    setShown(false);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => { setTrack(null); setBusy(""); }, 260);
  }, []);

  useEffect(() => {
    const onOpen = (e) => {
      const tr = e.detail && e.detail.track;
      if (!tr) return;
      clearTimeout(closeTimer.current);
      setBusy("");
      setTrack(tr);
      requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => { window.removeEventListener(OPEN_EVENT, onOpen); clearTimeout(closeTimer.current); };
  }, []);

  useEffect(() => {
    if (!track) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [track, close]);

  if (!track || typeof document === "undefined") return null;

  const last = readLast();
  const artistName = (typeof track.artist === "string" ? track.artist : track.artist?.name) || "";
  const isCurrentPlayingTrack = !!(currentTrack && (currentTrack.id === track.id || (upgrade.videoId && currentTrack.videoId === upgrade.videoId)));

  const pick = async (opt) => {
    if (busy) return;
    setBusy(opt.id);
    writeLast(opt.id);
    try {
      await Api.downloadSong(track, { format: opt.format });
      pushToast(tx(`Mengunduh sebagai ${opt.title[0]}\u2026`, `Downloading as ${opt.title[1]}\u2026`));
      close();
    } catch (err) {
      setBusy("");
      pushToast(err && err.message && !/videoId/i.test(err.message)
        ? err.message
        : tx("Gagal memulai unduhan", "Couldn\u2019t start the download"));
    }
  };

  const pickHiRes = async () => {
    if (busy || upgrade.status === "running") return;
    if (upgrade.status === "no_upgrade") return;
    if (upgrade.status === "error" && !upgrade.canRetry) return;

    writeLast("flac-hires");

    if (upgrade.isHiRes) {
      setBusy("flac-hires");
      try {
        if (upgrade.videoId) Api.invalidateStreamTicket(upgrade.videoId);
        await Api.downloadSong(track, { format: "flac" });
        pushToast(tx("Mengunduh sebagai FLAC Hi-Res\u2026", "Downloading as FLAC Hi-Res\u2026"));
        close();
      } catch (err) {
        setBusy("");
        pushToast(err && err.message && !/videoId/i.test(err.message)
          ? err.message
          : tx("Gagal memulai unduhan", "Couldn\u2019t start the download"));
      }
      return;
    }

    const res = await upgrade.start();
    if (!res) return;

    if (res.upgraded || res.reason === "sudah-hi-res") {
      setBusy("flac-hires");
      try {
        if (upgrade.videoId) Api.invalidateStreamTicket(upgrade.videoId);
        await Api.downloadSong(track, { format: "flac" });
        if (res.upgraded && isCurrentPlayingTrack) {
          pushToast(`${res.message} ${tx("Mengunduh FLAC Hi-Res\u2026", "Downloading FLAC Hi-Res\u2026")}`);
        } else {
          pushToast(tx("Mengunduh sebagai FLAC Hi-Res\u2026", "Downloading as FLAC Hi-Res\u2026"));
        }
        close();
      } catch (err) {
        setBusy("");
        pushToast(err && err.message && !/videoId/i.test(err.message)
          ? err.message
          : tx("Gagal memulai unduhan", "Couldn\u2019t start the download"));
      }
    }
  };

  const showHiResOption =
    track.source !== "local"
    && !upgrade.disabled
    && (upgrade.loadingInfo || upgrade.flacFormat?.lossless || upgrade.isHiRes || upgrade.status !== "idle");

  let hiResSub = tx("Upgrade ke 24-bit (hingga 192 kHz) & unduh", "Upgrade to 24-bit (up to 192 kHz) & download");
  let hiResSubErr = false;
  let hiResBadge = null;
  let hiResDisabled = !!busy || upgrade.status === "running" || upgrade.loadingInfo;

  if (upgrade.loadingInfo) {
    hiResSub = tx("Memeriksa ketersediaan kualitas…", "Checking quality availability…");
  } else if (upgrade.status === "running") {
    hiResSub = tx("Menyiapkan Hi-Res\u2026", "Preparing Hi-Res\u2026");
  } else if (upgrade.isHiRes) {
    const bits = upgrade.flacFormat?.bitsPerSample || upgrade.after?.bitsPerSample || 24;
    const khz = formatSampleRateKhz(upgrade.flacFormat?.sampleRateHz || upgrade.after?.sampleRate);
    const spec = khz ? `${bits}-bit / ${khz} kHz` : `${bits}-bit`;
    hiResSub = `${spec} \u00b7 ${tx("Siap diunduh", "Ready to download")}`;
    hiResDisabled = !!busy;
  } else if (upgrade.status === "no_upgrade") {
    hiResSub = `${upgrade.message} \u2014 ${tx("gunakan FLAC di bawah", "use FLAC below")}`;
    hiResDisabled = true;
  } else if (upgrade.status === "error") {
    hiResSub = upgrade.message;
    hiResSubErr = true;
    if (upgrade.canRetry) {
      hiResBadge = tx("Coba lagi", "Try again");
      hiResDisabled = !!busy;
    } else {
      hiResDisabled = true;
    }
  }

  return createPortal(
    <div className={`cosmicx-dl-layer ${shown ? "shown" : ""}`} role="presentation">
      <div className="cosmicx-dl-backdrop" onClick={close} />
      <div className="cosmicx-dl-sheet" role="dialog" aria-modal="true" aria-label={tx("Unduh lagu", "Download song")}>
        <div className="cosmicx-dl-grip" aria-hidden="true" />
        <div className="cosmicx-dl-head">
          <div className="cosmicx-dl-cover">
            <SmartCover src={track.cover || track.thumbnail} seed={String(track.id || track.title || "")} size={88} radius={8} />
          </div>
          <div className="cosmicx-dl-meta">
            <div className="cosmicx-dl-title">{tx("Unduh lagu", "Download song")}</div>
            <div className="cosmicx-dl-track">{track.title}{artistName ? ` \u00b7 ${artistName}` : ""}</div>
          </div>
          <button type="button" className="cosmicx-dl-x" onClick={close} aria-label={tx("Tutup", "Close")}><X size={18} /></button>
        </div>

        <div className="cosmicx-dl-list">
          {showHiResOption && (
            <button
              type="button"
              disabled={hiResDisabled}
              className={`cosmicx-dl-row is-hires ${last === "flac-hires" ? "is-last" : ""} ${(upgrade.status === "no_upgrade" || (upgrade.status === "error" && !upgrade.canRetry)) ? "is-muted" : ""}`.trim()}
              onClick={pickHiRes}
            >
              <span className="cosmicx-dl-ico"><Sparkles size={19} /></span>
              <span className="cosmicx-dl-txt">
                <span className="t">
                  FLAC Hi-Res
                  <LosslessBadge tier="hires" size="md" onDark />
                  {hiResBadge && <span className="cosmicx-dl-badge">{hiResBadge}</span>}
                </span>
                <span className={`s ${hiResSubErr ? "is-err" : ""}`}>{hiResSub}</span>
              </span>
              <span className="cosmicx-dl-end">
                {(busy === "flac-hires" || upgrade.status === "running")
                  ? <span className="cosmicx-dl-spin" aria-hidden="true" />
                  : upgrade.status === "error" && upgrade.canRetry
                  ? <RotateCcw size={17} />
                  : last === "flac-hires" && upgrade.isHiRes
                  ? <Check size={18} />
                  : <Download size={17} />}
              </span>
            </button>
          )}

          {DOWNLOAD_OPTIONS.map((opt) => {
            const loading = busy === opt.id;
            const Icon = opt.Icon;
            // Provider menjamin lossless untuk semua lagu remote; Hi-Res hanya kalau pernah terverifikasi.
            const rq = opt.id === "flac" ? getRememberedQuality(track) : null;
            const showLossless = opt.id === "flac" && (!!rq || !!losslessKindForTrack(track));
            const badge = showLossless ? null : opt.badge;
            return (
              <button
                key={opt.id} type="button" disabled={!!busy && !loading}
                className={`cosmicx-dl-row ${last === opt.id ? "is-last" : ""}`}
                onClick={() => pick(opt)}
              >
                <span className="cosmicx-dl-ico"><Icon size={19} /></span>
                <span className="cosmicx-dl-txt">
                  <span className="t">
                    {en ? opt.title[1] : opt.title[0]}
                    {showLossless && <LosslessBadge tier={(rq?.tier === "hires" || upgrade.isHiRes) ? "hires" : "lossless"} size="md" onDark />}
                    {badge && <span className="cosmicx-dl-badge">{badge}</span>}
                  </span>
                  <span className="s">{en ? opt.sub[1] : opt.sub[0]}</span>
                </span>
                <span className="cosmicx-dl-end">
                  {loading ? <span className="cosmicx-dl-spin" aria-hidden="true" /> : last === opt.id ? <Check size={18} /> : <Download size={17} />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
