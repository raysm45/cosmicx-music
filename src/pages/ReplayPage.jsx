import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { X, Play, Download, Share2, ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "../router.jsx";
import { useUI, usePlayer } from "../context.jsx";
import { Api } from "../lib/api.js";
import { SmartCover } from "../lib/brand.jsx";
import {
  defaultReplayYear, replaySeasonYear, nextSeasonStart, loadLocalLog, logFromServerRows, pickBestLog,
  buildStats, toPlayable, localReplayYears,
} from "../lib/replay.js";

/* ------------------------------------------------------------------ teks ---- */

const TXT = {
  id: {
    brand: "Cosmicx Replay", loading: "Menyiapkan Replay kamu\u2026", close: "Tutup", prev: "Sebelumnya", next: "Berikutnya",
    introSub: "Tahun musikmu, dirangkum.", introHint: "Ketuk untuk lanjut",
    minutesPre: "Tahun ini kamu mendengarkan", minutes: "menit", minutesSub: (h, plays, uniq) => `\u2248 ${h} jam \u00b7 ${plays} putaran \u00b7 ${uniq} lagu berbeda`,
    films: (n) => `Itu setara menonton ${n} film berturut-turut.`,
    topArtist: "Artis nomor 1 kamu", plays: (n) => `${n}\u00d7 diputar`, alsoLoved: "Yang juga sering kamu putar",
    topSongs: "5 lagu teratas kamu", topAlbum: "Album favoritmu",
    personaPre: "Kamu adalah", peak: (h) => `Jam puncakmu: ${h}`,
    persona: {
      morning: ["Si Pagi Ceria", "Hari kamu dimulai dengan musik. Sebagian besar putaranmu terjadi di pagi hari."],
      afternoon: ["Penjelajah Siang", "Musik menemanimu di sela aktivitas siang. Putaran terbanyakmu ada di tengah hari."],
      evening: ["Pendengar Senja", "Sore sampai malam adalah waktu emasmu untuk menekan play."],
      night: ["Burung Hantu", "Dunia tidur, kamu masih memutar lagu. Putaran terbanyakmu terjadi larut malam."],
    },
    monthsTitle: "Bulan paling ramai", monthSub: (m, n) => `${m} jadi puncak dengan ${n} putaran.`,
    daysTitle: "Konsistensimu", days: (n) => `${n} hari`, daysSub: "kamu mendengarkan musik tahun ini",
    streak: (n) => `Streak terpanjang: ${n} hari berturut-turut`, topDay: (d, n) => `Hari paling ramai: ${d} (${n} putaran)`,
    summary: "Ringkasan kamu", songs: "Lagu", artists: "Artis",
    playReplay: "Putar Replay", saveImage: "Simpan gambar", share: "Bagikan", copied: "Gambar disimpan",
    emptyTitle: "Replay kamu belum cukup data", emptySub: "Dengarkan lebih banyak lagu. Setelah ada riwayat putar, Replay kamu muncul di sini.",
    notSeason: (d) => `Replay resmi hadir 1 Desember (${d}). Yang kamu lihat adalah data sejauh ini.`,
    back: "Kembali ke Beranda", year: "Tahun",
    shareText: (y, m, a) => `Replay ${y} aku di Cosmicx: ${m} menit musik, artis teratas ${a}.`,
  },
  en: {
    brand: "Cosmicx Replay", loading: "Getting your Replay ready\u2026", close: "Close", prev: "Previous", next: "Next",
    introSub: "Your year in music, wrapped.", introHint: "Tap to continue",
    minutesPre: "This year you listened for", minutes: "minutes", minutesSub: (h, plays, uniq) => `\u2248 ${h} hours \u00b7 ${plays} plays \u00b7 ${uniq} different songs`,
    films: (n) => `That's like watching ${n} movies back to back.`,
    topArtist: "Your #1 artist", plays: (n) => `${n} plays`, alsoLoved: "Also on heavy rotation",
    topSongs: "Your top 5 songs", topAlbum: "Your favorite album",
    personaPre: "You are", peak: (h) => `Your peak hour: ${h}`,
    persona: {
      morning: ["The Early Bird", "Your day starts with music. Most of your plays happen in the morning."],
      afternoon: ["The Daytime Drifter", "Music keeps you company through the day. Your plays peak around midday."],
      evening: ["The Golden Hour Listener", "Late afternoon into the evening is your prime time to press play."],
      night: ["The Night Owl", "The world sleeps while you keep the music going. Most of your plays happen late at night."],
    },
    monthsTitle: "Your busiest month", monthSub: (m, n) => `${m} peaked with ${n} plays.`,
    daysTitle: "Your consistency", days: (n) => `${n} days`, daysSub: "you listened to music this year",
    streak: (n) => `Longest streak: ${n} days in a row`, topDay: (d, n) => `Busiest day: ${d} (${n} plays)`,
    summary: "Your summary", songs: "Songs", artists: "Artists",
    playReplay: "Play Replay", saveImage: "Save image", share: "Share", copied: "Image saved",
    emptyTitle: "Not enough data for your Replay yet", emptySub: "Listen to more songs. Once you have some play history, your Replay shows up here.",
    notSeason: (d) => `The official Replay arrives on ${d}. This is your data so far.`,
    back: "Back to Home", year: "Year",
    shareText: (y, m, a) => `My ${y} Replay on Cosmicx: ${m} minutes of music, top artist ${a}.`,
  },
};

const SLIDE_MS = 7000;
const nf = (lang) => new Intl.NumberFormat(lang === "en" ? "en-US" : "id-ID");

/* ------------------------------------------------------------- util kecil ---- */

function useCountUp(target, run, ms = 1400) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!run) return undefined;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setV(target); return undefined; }
    let raf = 0; const t0 = performance.now();
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / ms);
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, run, ms]);
  return v;
}

const hourLabel = (h, lang) => (lang === "en"
  ? `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`
  : `${String(h).padStart(2, "0")}.00`);

function monthName(m, lang, style = "long") {
  return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "id-ID", { month: style }).format(new Date(2000, m, 1));
}
function dayLabel(key, lang) {
  const [y, m, d] = key.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "id-ID", { day: "numeric", month: "long" }).format(new Date(y, m - 1, d));
}

/* ------------------------------------------------------- heatmap konsistensi ---- */

function Heatmap({ year, days }) {
  const cells = [];
  const first = new Date(year, 0, 1);
  const lead = first.getDay();
  const total = (new Date(year, 11, 31) - first) / 86400000 + 1;
  const max = Math.max(1, ...Object.values(days));
  for (let i = 0; i < total; i++) {
    const d = new Date(year, 0, 1 + i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const n = days[k] || 0;
    const lvl = n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999));
    const col = Math.floor((i + lead) / 7); const row = (i + lead) % 7;
    cells.push(<rect key={k} x={col * 12} y={row * 12} width="10" height="10" rx="2.5" className={`rp-hm l${lvl}`} style={{ "--d": `${Math.min(col * 14, 700)}ms` }} />);
  }
  const cols = Math.ceil((total + lead) / 7);
  return <svg className="rp-heat" viewBox={`0 0 ${cols * 12} 84`} role="img" aria-hidden="true">{cells}</svg>;
}

/* ----------------------------------------------------------------- slides ---- */

function SlideIntro({ s, L }) {
  return (
    <div className="rp-slide rp-center">
      <div className="rp-kicker">{L.brand}</div>
      <div className="rp-bigyear">{s.year}</div>
      <p className="rp-lead">{L.introSub}</p>
      <div className="rp-hint">{L.introHint}</div>
    </div>
  );
}

function SlideMinutes({ s, L, lang }) {
  const n = useCountUp(s.totalMinutes, true);
  const films = Math.max(1, Math.round(s.totalMinutes / 110));
  const format = nf(lang);
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.minutesPre}</p>
      <div className="rp-bignum">{format.format(n)}</div>
      <div className="rp-unit">{L.minutes}</div>
      <p className="rp-sub">{L.minutesSub(format.format(Math.round(s.totalMinutes / 60)), format.format(s.totalPlays), format.format(s.uniqueTracks))}</p>
      {s.totalMinutes >= 110 && <p className="rp-fact">{L.films(format.format(films))}</p>}
    </div>
  );
}

function SlideArtist({ s, L, lang }) {
  const top = s.topArtists[0];
  if (!top) return null;
  const rest = s.topArtists.slice(1, 5);
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.topArtist}</p>
      <div className="rp-hero-cover round"><SmartCover src={top.cover} seed={top.name} size={220} radius={999} style={{ width: "100%", height: "100%" }} /></div>
      <h2 className="rp-title">{top.name}</h2>
      <p className="rp-sub">{L.plays(nf(lang).format(top.plays))}</p>
      {rest.length > 0 && (
        <div className="rp-chips">
          <span className="rp-chips-label">{L.alsoLoved}</span>
          {rest.map((a) => <span key={a.name} className="rp-chip">{a.name}</span>)}
        </div>
      )}
    </div>
  );
}

function SlideSongs({ s, L, lang }) {
  const list = s.topTracks.slice(0, 5);
  return (
    <div className="rp-slide">
      <p className="rp-lead sm">{L.topSongs}</p>
      <ol className="rp-list">
        {list.map((t, i) => (
          <li key={t.id} className="rp-li" style={{ "--i": i }}>
            <span className="rp-rank">{i + 1}</span>
            <span className="rp-li-cover"><SmartCover src={t.cover} seed={t.id + t.title} size={52} radius={8} style={{ width: "100%", height: "100%" }} /></span>
            <span className="rp-li-meta"><b>{t.title}</b><small>{t.artist}</small></span>
            <span className="rp-li-n">{nf(lang).format(t.plays)}{"\u00d7"}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SlideAlbum({ s, L, lang }) {
  const al = s.topAlbums[0];
  if (!al) return null;
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.topAlbum}</p>
      <div className="rp-hero-cover"><SmartCover src={al.cover} seed={al.title} size={240} radius={16} style={{ width: "100%", height: "100%" }} /></div>
      <h2 className="rp-title">{al.title}</h2>
      <p className="rp-sub">{al.artist}{" \u00b7 "}{L.plays(nf(lang).format(al.plays))}</p>
    </div>
  );
}

function SlidePersona({ s, L, lang }) {
  const [title, desc] = L.persona[s.persona];
  const max = Math.max(1, ...s.hours);
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.personaPre}</p>
      <h2 className="rp-title big">{title}</h2>
      <p className="rp-sub">{desc}</p>
      <div className="rp-bars hours" role="img" aria-hidden="true">
        {s.hours.map((n, h) => (
          <i key={h} className={h === s.peakHour ? "peak" : ""} style={{ "--h": `${Math.max(4, (n / max) * 100)}%`, "--i": h }} />
        ))}
      </div>
      <div className="rp-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
      <p className="rp-fact">{L.peak(hourLabel(s.peakHour, lang))}</p>
    </div>
  );
}

function SlideMonths({ s, L, lang }) {
  const max = Math.max(1, ...s.months.map((m) => m.plays));
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.monthsTitle}</p>
      <h2 className="rp-title big">{monthName(s.peakMonth, lang)}</h2>
      <p className="rp-sub">{L.monthSub(monthName(s.peakMonth, lang), nf(lang).format(s.months[s.peakMonth].plays))}</p>
      <div className="rp-bars months" role="img" aria-hidden="true">
        {s.months.map((m, i) => (
          <i key={i} className={i === s.peakMonth ? "peak" : ""} style={{ "--h": `${Math.max(4, (m.plays / max) * 100)}%`, "--i": i }} />
        ))}
      </div>
      <div className="rp-axis months">{s.months.map((_, i) => <span key={i}>{monthName(i, lang, "narrow")}</span>)}</div>
    </div>
  );
}

function SlideDays({ s, L, lang }) {
  const n = useCountUp(s.activeDays, true, 1100);
  return (
    <div className="rp-slide rp-center">
      <p className="rp-lead sm">{L.daysTitle}</p>
      <div className="rp-bignum sm">{L.days(nf(lang).format(n))}</div>
      <p className="rp-sub">{L.daysSub}</p>
      <Heatmap year={s.year} days={s.days} />
      {s.streak > 1 && <p className="rp-fact">{L.streak(s.streak)}</p>}
      {s.topDay && <p className="rp-fact dim">{L.topDay(dayLabel(s.topDay.date, lang), s.topDay.plays)}</p>}
    </div>
  );
}

function SlideSummary({ s, L, lang, onPlay, onSave, onShare }) {
  return (
    <div className="rp-slide">
      <p className="rp-lead sm">{L.summary}{" \u00b7 "}{s.year}</p>
      <div className="rp-sum-grid">
        <div>
          <h3>{L.songs}</h3>
          <ol>{s.topTracks.slice(0, 5).map((t, i) => <li key={t.id}><span>{i + 1}</span><b>{t.title}</b></li>)}</ol>
        </div>
        <div>
          <h3>{L.artists}</h3>
          <ol>{s.topArtists.slice(0, 5).map((a, i) => <li key={a.name}><span>{i + 1}</span><b>{a.name}</b></li>)}</ol>
        </div>
      </div>
      <div className="rp-sum-stat"><b>{nf(lang).format(s.totalMinutes)}</b><span>{L.minutes}</span></div>
      <div className="rp-actions">
        <button type="button" className="rp-btn primary" onClick={onPlay}><Play size={16} fill="currentColor" />{L.playReplay}</button>
        <button type="button" className="rp-btn" onClick={onSave}><Download size={16} />{L.saveImage}</button>
        <button type="button" className="rp-btn" onClick={onShare}><Share2 size={16} />{L.share}</button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------- gambar untuk dibagikan ---- */

function ellipsize(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}\u2026`).width > maxW) t = t.slice(0, -1);
  return `${t}\u2026`;
}

async function renderShareImage(s, L, lang) {
  const W = 1080; const H = 1920;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#14143a"); g.addColorStop(0.5, "#5b2bff"); g.addColorStop(1, "#ff3d8a");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const glow = (x, y, r, col) => { const rg = ctx.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, col); rg.addColorStop(1, "rgba(255,255,255,0)"); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); };
  glow(900, 250, 700, "rgba(255,160,90,.35)"); glow(120, 1500, 800, "rgba(90,200,255,.28)");
  const font = (w, px) => { ctx.font = `${w} ${px}px Inter, "Segoe UI", system-ui, sans-serif`; };
  ctx.fillStyle = "#fff"; ctx.textBaseline = "alphabetic";
  font(700, 44); ctx.globalAlpha = 0.85; ctx.fillText(L.brand.toUpperCase(), 90, 160); ctx.globalAlpha = 1;
  font(900, 230); ctx.fillText(String(s.year), 80, 380);
  font(600, 46); ctx.globalAlpha = 0.85; ctx.fillText(`${nf(lang).format(s.totalMinutes)} ${L.minutes}`, 90, 470); ctx.globalAlpha = 1;

  const col = (x, title, rows) => {
    font(700, 40); ctx.globalAlpha = 0.7; ctx.fillText(title.toUpperCase(), x, 640); ctx.globalAlpha = 1;
    rows.forEach((r, i) => {
      const y = 740 + i * 150;
      font(800, 54); ctx.globalAlpha = 0.55; ctx.fillText(String(i + 1), x, y); ctx.globalAlpha = 1;
      font(700, 44); ctx.fillText(ellipsize(ctx, r[0], 380), x + 62, y);
      if (r[1]) { font(500, 34); ctx.globalAlpha = 0.7; ctx.fillText(ellipsize(ctx, r[1], 380), x + 62, y + 48); ctx.globalAlpha = 1; }
    });
  };
  col(90, L.songs, s.topTracks.slice(0, 5).map((t) => [t.title, t.artist]));
  col(560, L.artists, s.topArtists.slice(0, 5).map((a) => [a.name, L.plays(nf(lang).format(a.plays))]));

  font(600, 40); ctx.globalAlpha = 0.8;
  ctx.fillText(`${monthName(s.peakMonth, lang)} \u00b7 ${L.persona[s.persona][0]}`, 90, 1640); ctx.globalAlpha = 1;
  font(800, 56); ctx.fillText("music.cosmicx.fun", 90, 1780);
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}

/* ---------------------------------------------------------------- halaman ---- */

const THEMES = ["t-intro", "t-minutes", "t-artist", "t-songs", "t-album", "t-persona", "t-months", "t-days", "t-summary"];

export function ReplayPage() {
  const { params, navigate } = useRouter();
  const { authUser, settings, pushToast } = useUI();
  const { playList } = usePlayer();
  const lang = settings?.language === "en" ? "en" : "id";
  const L = TXT[lang];
  const year = Number(params.year) || defaultReplayYear();
  const userId = authUser?.id;
  const hasUser = !!authUser;

  const [stats, setStats] = useState(undefined); // undefined = memuat, null = kosong
  useEffect(() => {
    let alive = true;
    setStats(undefined);
    const local = loadLocalLog(userId, year);
    const finish = (best) => { if (alive) setStats(buildStats(best) || null); };
    if (!hasUser) { finish(local); return () => { alive = false; }; }
    const timeout = new Promise((r) => setTimeout(() => r(null), 3000));
    Promise.race([Api.history(5000).catch(() => null), timeout]).then((rows) => {
      const server = Array.isArray(rows) ? logFromServerRows(rows, year) : null;
      finish(pickBestLog(local, server).log);
    });
    return () => { alive = false; };
  }, [hasUser, userId, year]);

  const slides = useMemo(() => {
    if (!stats) return [];
    const list = [["t-intro", "intro"], ["t-minutes", "minutes"], ["t-artist", "artist"], ["t-songs", "songs"]];
    if (stats.topAlbums[0]) list.push(["t-album", "album"]);
    list.push(["t-persona", "persona"], ["t-months", "months"], ["t-days", "days"], ["t-summary", "summary"]);
    return list.filter(([, k]) => (k !== "artist" || stats.topArtists[0]));
  }, [stats]);

  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => { setIdx(0); }, [year, stats]);
  const last = slides.length - 1;
  const go = useCallback((d) => setIdx((i) => Math.max(0, Math.min(last, i + d))), [last]);
  const close = useCallback(() => navigate("home"), [navigate]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, close]);

  const down = useRef({ t: 0, x: 0, y: 0 });
  const onPointerDown = (e) => { down.current = { t: Date.now(), x: e.clientX, y: e.clientY }; setPaused(true); };
  const onPointerUp = (e) => {
    setPaused(false);
    if (e.target.closest("button, a")) return;
    const moved = Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y);
    if (Date.now() - down.current.t > 260 || moved > 12) return;
    const r = e.currentTarget.getBoundingClientRect();
    go(e.clientX - r.left < r.width * 0.32 ? -1 : 1);
  };

  const playReplay = () => {
    const tracks = stats.topTracks.map((t) => toPlayable(t.entry));
    if (tracks.length) playList(tracks, 0);
  };
  const saveImage = async () => {
    const blob = await renderShareImage(stats, L, lang);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `cosmicx-replay-${stats.year}.png`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    pushToast(L.copied);
  };
  const share = async () => {
    const text = L.shareText(stats.year, nf(lang).format(stats.totalMinutes), stats.topArtists[0]?.name || "-");
    try {
      const blob = await renderShareImage(stats, L, lang);
      const file = blob ? new File([blob], `cosmicx-replay-${stats.year}.png`, { type: "image/png" }) : null;
      if (file && navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text }); return; }
      if (navigator.share) { await navigator.share({ text, url: window.location.origin }); return; }
    } catch (err) { if (err?.name === "AbortError") return; }
    saveImage();
  };

  const inSeason = replaySeasonYear() === year;
  const years = useMemo(() => {
    const set = new Set([...localReplayYears(userId), defaultReplayYear()]);
    return [...set].sort((a, b) => b - a);
  }, [userId, stats]);

  /* ----- render ----- */
  let body;
  let theme = "t-intro";
  if (stats === undefined) {
    body = <div className="rp-slide rp-center"><div className="rp-spin" /><p className="rp-sub">{L.loading}</p></div>;
  } else if (stats === null || stats.totalPlays < 3) {
    theme = "t-summary";
    body = (
      <div className="rp-slide rp-center">
        <div className="rp-kicker">{L.brand} {year}</div>
        <h2 className="rp-title">{L.emptyTitle}</h2>
        <p className="rp-sub">{L.emptySub}</p>
        <div className="rp-actions"><button type="button" className="rp-btn primary" onClick={close}>{L.back}</button></div>
      </div>
    );
  } else {
    const key = slides[idx]?.[1];
    theme = key === "persona" ? `t-persona p-${stats.persona}` : slides[idx]?.[0] || "t-intro";
    const props = { s: stats, L, lang };
    body = ({
      intro: <SlideIntro {...props} />, minutes: <SlideMinutes {...props} />, artist: <SlideArtist {...props} />,
      songs: <SlideSongs {...props} />, album: <SlideAlbum {...props} />, persona: <SlidePersona {...props} />,
      months: <SlideMonths {...props} />, days: <SlideDays {...props} />,
      summary: <SlideSummary {...props} onPlay={playReplay} onSave={saveImage} onShare={share} />,
    })[key];
  }

  const ready = stats && stats.totalPlays >= 3;
  return createPortal(
    <div className={`rp-stage ${theme}`} role="dialog" aria-modal="true" aria-label={`${L.brand} ${year}`}>
      <div className="rp-backdrop" aria-hidden="true" />
      <div className="rp-card" onPointerDown={ready ? onPointerDown : undefined} onPointerUp={ready ? onPointerUp : undefined} onPointerCancel={() => setPaused(false)}>
        <div className="rp-top">
          {ready && (
            <div className="rp-segs" aria-hidden="true">
              {slides.map((_, i) => (
                <span key={i} className={`rp-seg ${i < idx ? "done" : ""} ${i === idx ? "now" : ""}`}>
                  {i === idx && (
                    <i
                      className={i === last ? "full" : ""} style={{ animationDuration: `${SLIDE_MS}ms`, animationPlayState: paused ? "paused" : "running" }}
                      onAnimationEnd={() => { if (i < last) go(1); }}
                    />
                  )}
                </span>
              ))}
            </div>
          )}
          <div className="rp-top-row">
            <span className="rp-brand">{L.brand} {year}</span>
            {years.length > 1 && (
              <select className="rp-year" aria-label={L.year} value={year} onChange={(e) => navigate("replayYear", { params: { year: e.target.value } })} onPointerDown={(e) => e.stopPropagation()}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            )}
            <button type="button" className="rp-x" onClick={close} aria-label={L.close}><X size={20} /></button>
          </div>
          {ready && !inSeason && year === new Date().getFullYear() && <p className="rp-note">{L.notSeason(nextSeasonStart().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { day: "numeric", month: "long", year: "numeric" }))}</p>}
        </div>
        <div className="rp-body" key={`${year}-${idx}-${stats === undefined ? "l" : "r"}`}>{body}</div>
        {ready && (
          <>
            <button type="button" className="rp-nav prev" onClick={() => go(-1)} disabled={idx === 0} aria-label={L.prev}><ChevronLeft size={22} /></button>
            <button type="button" className="rp-nav next" onClick={() => go(1)} disabled={idx === last} aria-label={L.next}><ChevronRight size={22} /></button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
