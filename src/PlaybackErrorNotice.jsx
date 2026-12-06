import React, { useEffect, useState } from "react";
import { AlertTriangle, RotateCcw, SkipForward, Send, Check, ChevronDown } from "lucide-react";
import { usePlayer, useUI } from "./context.jsx";
import { describePlaybackError, MEDIA_ERR_NAME } from "./lib/playbackError.js";
import "./styles/playback-error.css";

/** Error aktif untuk lagu yang sedang diputar (null kalau tidak ada). */
export function useActivePlaybackError() {
  const { playbackError, currentTrack } = usePlayer();
  return playbackError && currentTrack && playbackError.id === currentTrack.id ? playbackError : null;
}

/**
 * Panel error lengkap (Now Playing mobile & desktop): penyebab dalam bahasa manusia, saran perbaikan,
 * tombol Coba lagi / Lewati / Laporkan ke dev, dan detail teknis yang bisa dibuka.
 */
export function PlaybackErrorNotice({ className = "" }) {
  const err = useActivePlaybackError();
  const { retryPlayback, reportPlaybackError, next } = usePlayer();
  const { settings } = useUI();
  const [state, setState] = useState("idle"); // idle | sending | sent
  const [open, setOpen] = useState(false);

  useEffect(() => { setState("idle"); setOpen(false); }, [err?.code, err?.id, err?.at]);

  if (!err) return null;
  const en = settings.language === "en";
  const tx = (id, enText) => (en ? enText : id);
  const msg = describePlaybackError(err, en ? "en" : "id");
  const canReport = err.kind !== "offline";

  const report = async () => {
    if (state !== "idle") return;
    setState("sending");
    const res = await reportPlaybackError();
    setState(res?.ok ? "sent" : "idle");
  };

  return (
    <div className={`cx-perr ${className}`} role="alert" aria-live="assertive">
      <div className="cx-perr-head">
        <span className="cx-perr-ico" aria-hidden="true"><AlertTriangle size={18} /></span>
        <div className="cx-perr-txt">
          <div className="cx-perr-title">{msg.title}</div>
          <div className="cx-perr-hint">{msg.hint}</div>
        </div>
      </div>
      <div className="cx-perr-actions">
        <button type="button" className="cx-perr-btn primary" onClick={retryPlayback}>
          <RotateCcw size={15} aria-hidden="true" /><span>{tx("Coba lagi", "Try again")}</span>
        </button>
        <button type="button" className="cx-perr-btn" onClick={() => next(false)}>
          <SkipForward size={15} aria-hidden="true" /><span>{tx("Lewati", "Skip")}</span>
        </button>
        {canReport && (
          <button type="button" className="cx-perr-btn" onClick={report} disabled={state === "sending"} aria-live="polite">
            {state === "sent" ? <Check size={15} aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
            <span>{state === "sent" ? tx("Terkirim", "Sent") : state === "sending" ? tx("Mengirim\u2026", "Sending\u2026") : tx("Laporkan ke dev", "Report to dev")}</span>
          </button>
        )}
      </div>
      <button type="button" className={`cx-perr-more ${open ? "open" : ""}`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span>{tx("Detail teknis", "Technical details")}</span><ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="cx-perr-detail">
          <div><b>{tx("Kode", "Code")}</b> {err.code}</div>
          {err.httpStatus ? <div><b>HTTP</b> {err.httpStatus}</div> : null}
          {err.mediaCode ? <div><b>MediaError</b> {err.mediaCode} ({MEDIA_ERR_NAME[err.mediaCode] || "?"})</div> : null}
          {err.message ? <div><b>{tx("Pesan", "Message")}</b> {err.message}</div> : null}
          {err.attempts ? <div><b>{tx("Percobaan ulang", "Retries")}</b> {err.attempts}</div> : null}
        </div>
      )}
    </div>
  );
}

/** Versi satu baris untuk tempat sempit (player bar desktop, mini player mobile). */
export function PlaybackErrorInline({ className = "" }) {
  const err = useActivePlaybackError();
  const { retryPlayback } = usePlayer();
  const { settings } = useUI();
  if (!err) return null;
  const en = settings.language === "en";
  const msg = describePlaybackError(err, en ? "en" : "id");
  const stop = (e) => e.stopPropagation();
  return (
    <span className={`cx-perr-inline ${className}`} role="alert" title={`${msg.title}. ${msg.hint}`}>
      <AlertTriangle size={12} aria-hidden="true" />
      <span className="cx-perr-inline-t">{msg.short}</span>
      <button
        type="button" className="cx-perr-inline-btn"
        onClick={(e) => { stop(e); retryPlayback(); }} onPointerDown={stop}
        aria-label={en ? "Try again" : "Coba lagi"}
      >
        <RotateCcw size={12} aria-hidden="true" /><span>{en ? "Retry" : "Ulangi"}</span>
      </button>
    </span>
  );
}
