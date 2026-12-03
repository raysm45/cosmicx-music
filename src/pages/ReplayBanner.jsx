import React, { useState } from "react";
import { X } from "lucide-react";
import { useRouter } from "../router.jsx";
import { useUI } from "../context.jsx";
import { replaySeasonYear, isReplayDismissed, dismissReplay } from "../lib/replay.js";

/* Kartu promosi "Cosmicx Replay" di Beranda. Muncul otomatis tiap musim (1 Des - 31 Jan). */
export function ReplayBanner() {
  const { navigate } = useRouter();
  const { settings } = useUI();
  const year = replaySeasonYear();
  const [hidden, setHidden] = useState(() => (year ? isReplayDismissed(year) : true));
  if (!year || hidden) return null;
  const en = settings?.language === "en";
  return (
    <section className="rp-banner" aria-label={`Cosmicx Replay ${year}`}>
      <button type="button" className="rp-banner-main" onClick={() => navigate("replayYear", { params: { year } })}>
        <span className="rp-banner-glow" aria-hidden="true" />
        <span className="rp-banner-text">
          <span className="rp-banner-kicker">Cosmicx Replay</span>
          <span className="rp-banner-year">{year}</span>
          <span className="rp-banner-sub">{en ? "Your year in music is ready." : "Tahun musikmu sudah siap."}</span>
        </span>
        <span className="rp-banner-cta">{en ? "See my Replay" : "Lihat Replay-ku"}</span>
      </button>
      <button type="button" className="rp-banner-x" aria-label={en ? "Dismiss" : "Tutup"} onClick={() => { dismissReplay(year); setHidden(true); }}><X size={16} /></button>
    </section>
  );
}
