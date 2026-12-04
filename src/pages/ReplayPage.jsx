import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import "../styles/replay-scroll.css";
import { createPortal } from "react-dom";
import { X, Play, Download, Share2, ChevronDown } from "lucide-react";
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

/* ============ Replay vertikal: gulir ke bawah, tiap bagian satu layar ============ */

const XT = {
  id: { hi: (n) => (n ? `Halo, ${n}!` : "Halo!"), welcome: "Replay kamu sudah siap.", scroll: "Gulir ke bawah" },
  en: { hi: (n) => (n ? `Hey, ${n}!` : "Hey!"), welcome: "Your Replay is ready.", scroll: "Scroll down" },
};
const STARS = Array.from({ length: 48 }, (_, i) => ({ x: (i * 37.7) % 100, y: (i * 61.3) % 100, d: (i % 7) * 0.7, z: 1 + (i % 3) }));
const S = (i) => ({ "--i": i });
const fill = { width: "100%", height: "100%" };

function useSeen(c, idx) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setSeen(true); c.setActive(idx); }
    }, { root: c.scroller.current, rootMargin: "-40% 0px -40% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [c, idx]);
  return [ref, seen];
}

function Shell({ r, seen, theme, id, children }) {
  return (
    <section ref={r} id={`rv-${id}`} className={`rv-sec ${theme} ${seen ? "in" : ""}`}>
      <div className="rv-bg" aria-hidden="true"><i /><i /><i /></div>
      <div className="rv-c">{children}</div>
    </section>
  );
}

function SIntro({ s, L, x, name, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  return (
    <Shell r={r} seen={seen} theme="t-intro" id="intro">
      <div className="rv-orbit" aria-hidden="true"><i /><i /><i /></div>
      <p className="rv rv-hi" style={S(0)}>{x.hi(name)}</p>
      <p className="rv rv-lead" style={S(1)}>{L.brand}</p>
      <h1 className="rv rv-year" style={S(2)}>{s.year}</h1>
      <p className="rv rv-sub" style={S(4)}>{x.welcome} {L.introSub}</p>
      <div className="rv rv-cue" style={S(6)}>{x.scroll}<ChevronDown size={22} /></div>
    </Shell>
  );
}

function SMinutes({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const n = useCountUp(s.totalMinutes, seen);
  const f = nf(lang);
  return (
    <Shell r={r} seen={seen} theme="t-minutes" id="minutes">
      <p className="rv rv-lead" style={S(0)}>{L.minutesPre}</p>
      <div className="rv rv-num" style={S(1)}>{f.format(n)}</div>
      <p className="rv rv-hero sm" style={S(2)}>{L.minutes}</p>
      <p className="rv rv-sub" style={S(3)}>{L.minutesSub(f.format(Math.round(s.totalMinutes / 60)), f.format(s.totalPlays), f.format(s.uniqueTracks))}</p>
      <p className="rv rv-chip" style={S(4)}>{L.films(Math.max(1, Math.round(s.totalMinutes / 110)))}</p>
    </Shell>
  );
}

function SArtist({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const top = s.topArtists[0];
  return (
    <Shell r={r} seen={seen} theme="t-artist" id="artist">
      <p className="rv rv-lead" style={S(0)}>{L.topArtist}</p>
      <div className="rv rv-halo" style={S(1)}><span className="in"><SmartCover src={top.cover} seed={top.name} size={280} radius={999} style={fill} /></span></div>
      <h2 className="rv rv-hero" style={S(2)}>{top.name}</h2>
      <p className="rv rv-sub" style={S(3)}>{L.plays(nf(lang).format(top.plays))}</p>
      {s.topArtists.length > 1 && (
        <div className="rv rv-pills" style={S(4)}>
          <span>{L.alsoLoved}</span>
          {s.topArtists.slice(1, 5).map((a) => <b key={a.name} className="rv-chip">{a.name}</b>)}
        </div>
      )}
    </Shell>
  );
}

function SSongs({ s, L, lang, c, idx, onPlayFrom }) {
  const [r, seen] = useSeen(c, idx);
  const t = s.topTracks.slice(0, 5);
  const f = nf(lang);
  return (
    <Shell r={r} seen={seen} theme="t-songs" id="songs">
      <p className="rv rv-lead" style={S(0)}>{L.topSongs}</p>
      <button type="button" className="rv rv-vinyl" style={S(1)} onClick={() => onPlayFrom(0)} aria-label={`${L.playReplay}: ${t[0].title}`}>
        <span className="spin">
          <span className="disc" />
          <span className="lab"><SmartCover src={t[0].cover} seed={t[0].id + t[0].title} size={160} radius={999} style={fill} /></span>
        </span>
        <span className="badge">#1</span>
      </button>
      <h2 className="rv rv-hero sm" style={S(2)}>{t[0].title}</h2>
      <p className="rv rv-sub" style={S(3)}>{t[0].artist} {"\u00b7"} {L.plays(f.format(t[0].plays))}</p>
      <ol className="rv-rank">
        {t.slice(1).map((x, i) => (
          <li key={x.id} className={`rv ${i % 2 ? "fromR" : "fromL"}`} style={S(4 + i)}>
            <button type="button" onClick={() => onPlayFrom(i + 1)}>
              <span className="bar"><i style={{ "--w": x.plays / t[0].plays }} /></span>
              <em>{i + 2}</em>
              <span className="cv"><SmartCover src={x.cover} seed={x.id + x.title} size={48} radius={8} style={fill} /></span>
              <span className="tx"><b>{x.title}</b><small>{x.artist}</small></span>
              <span className="n">{f.format(x.plays)}{"\u00d7"}</span>
            </button>
          </li>
        ))}
      </ol>
    </Shell>
  );
}

function SAlbum({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const al = s.topAlbums[0];
  return (
    <Shell r={r} seen={seen} theme="t-album" id="album">
      <p className="rv rv-lead" style={S(0)}>{L.topAlbum}</p>
      <div className="rv rv-sleeve" style={S(1)}><SmartCover src={al.cover} seed={al.title} size={300} radius={14} style={fill} /></div>
      <h2 className="rv rv-hero sm" style={S(2)}>{al.title}</h2>
      <p className="rv rv-sub" style={S(3)}>{al.artist} {"\u00b7"} {L.plays(nf(lang).format(al.plays))}</p>
    </Shell>
  );
}

function SPersona({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const [name, desc] = L.persona[s.persona];
  const max = Math.max(1, ...s.hours);
  return (
    <Shell r={r} seen={seen} theme={`t-persona p-${s.persona}`} id="persona">
      <p className="rv rv-lead" style={S(0)}>{L.personaPre}</p>
      <h2 className="rv rv-hero" style={S(1)}>{name}</h2>
      <p className="rv rv-sub" style={S(2)}>{desc}</p>
      <div className="rv rv-hours" style={S(3)} aria-hidden="true">
        {s.hours.map((n, h) => <i key={h} className={h === s.peakHour ? "pk" : ""} style={{ "--h": n / max, "--d": `${h * 30}ms` }} />)}
      </div>
      <p className="rv rv-chip" style={S(4)}>{L.peak(hourLabel(s.peakHour, lang))}</p>
    </Shell>
  );
}

function SMonths({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const max = Math.max(1, ...s.months.map((m) => m.plays));
  const pm = monthName(s.peakMonth, lang);
  return (
    <Shell r={r} seen={seen} theme="t-months" id="months">
      <p className="rv rv-lead" style={S(0)}>{L.monthsTitle}</p>
      <h2 className="rv rv-hero" style={S(1)}>{pm}</h2>
      <p className="rv rv-sub" style={S(2)}>{L.monthSub(pm, nf(lang).format(s.months[s.peakMonth].plays))}</p>
      <div className="rv rv-months" style={S(3)} aria-hidden="true">
        {s.months.map((m, i) => (
          <div key={i} className={i === s.peakMonth ? "pk" : ""}>
            <i style={{ "--h": m.plays / max, "--d": `${i * 60}ms` }} />
            <span>{monthName(i, lang, "short")}</span>
          </div>
        ))}
      </div>
    </Shell>
  );
}

function SDays({ s, L, lang, c, idx }) {
  const [r, seen] = useSeen(c, idx);
  const n = useCountUp(s.activeDays, seen, 1200);
  return (
    <Shell r={r} seen={seen} theme="t-days" id="days">
      <p className="rv rv-lead" style={S(0)}>{L.daysTitle}</p>
      <div className="rv rv-num sm" style={S(1)}>{L.days(n)}</div>
      <p className="rv rv-sub" style={S(2)}>{L.daysSub}</p>
      <div className="rv rv-heat" style={S(3)}><Heatmap year={s.year} days={s.days} /></div>
      <p className="rv rv-chip" style={S(4)}>{L.streak(s.streak)}</p>
      {s.topDay && <p className="rv rv-sub" style={S(5)}>{L.topDay(dayLabel(s.topDay.date, lang), s.topDay.plays)}</p>}
    </Shell>
  );
}

function SSummary({ s, L, lang, c, idx, onPlay, onSave, onShare }) {
  const [r, seen] = useSeen(c, idx);
  return (
    <Shell r={r} seen={seen} theme="t-summary" id="summary">
      <p className="rv rv-lead" style={S(0)}>{L.summary} {"\u00b7"} {s.year}</p>
      <div className="rv rv-card" style={S(1)}>
        <div><h3>{L.songs}</h3><ol>{s.topTracks.slice(0, 5).map((t) => <li key={t.id}>{t.title}</li>)}</ol></div>
        <div><h3>{L.artists}</h3><ol>{s.topArtists.slice(0, 5).map((a) => <li key={a.name}>{a.name}</li>)}</ol></div>
        <p className="tot"><b>{nf(lang).format(s.totalMinutes)}</b> {L.minutes}</p>
      </div>
      <div className="rv rv-actions" style={S(2)}>
        <button type="button" className="rv-btn primary" onClick={onPlay}><Play size={16} fill="currentColor" />{L.playReplay}</button>
        <button type="button" className="rv-btn" onClick={onSave}><Download size={16} />{L.saveImage}</button>
        <button type="button" className="rv-btn" onClick={onShare}><Share2 size={16} />{L.share}</button>
      </div>
    </Shell>
  );
}

/* ---------------------------------------------------------------- halaman ---- */

export function ReplayPage() {
  const { params, navigate } = useRouter();
  const { authUser, settings, pushToast } = useUI();
  const { playList } = usePlayer();
  const lang = settings?.language === "en" ? "en" : "id";
  const L = TXT[lang];
  const x = XT[lang];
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

  const scroller = useRef(null);
  const bar = useRef(null);
  const [active, setActive] = useState(0);
  const c = useMemo(() => ({ scroller, setActive }), []);
  const close = useCallback(() => navigate("home"), [navigate]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  useEffect(() => { scroller.current?.focus({ preventScroll: true }); }, [stats]);
  const onScroll = (e) => {
    const el = e.currentTarget;
    const m = el.scrollHeight - el.clientHeight;
    if (bar.current) bar.current.style.transform = `scaleX(${m > 0 ? el.scrollTop / m : 0})`;
  };
  const playFrom = (i) => {
    const tracks = stats.topTracks.map((t) => toPlayable(t.entry));
    if (tracks.length) playList(tracks, i);
  };
  const playReplay = () => playFrom(0);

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

  const secs = useMemo(() => {
    if (!stats) return [];
    const l = [["intro", SIntro], ["minutes", SMinutes]];
    if (stats.topArtists[0]) l.push(["artist", SArtist]);
    l.push(["songs", SSongs]);
    if (stats.topAlbums[0]) l.push(["album", SAlbum]);
    l.push(["persona", SPersona], ["months", SMonths], ["days", SDays], ["summary", SSummary]);
    return l;
  }, [stats]);

  const ready = !!stats && stats.totalPlays >= 3;
  const p = {
    s: stats, L, x, lang, c, name: authUser?.name || authUser?.username || "",
    onPlay: playReplay, onSave: saveImage, onShare: share, onPlayFrom: playFrom,
  };
  let body;
  if (stats === undefined) {
    body = <section className="rv-sec t-intro in"><div className="rv-bg" aria-hidden="true"><i /><i /><i /></div><div className="rv-c"><div className="rv-spin" /><p className="rv-sub">{L.loading}</p></div></section>;
  } else if (!ready) {
    body = (
      <section className="rv-sec t-summary in">
        <div className="rv-bg" aria-hidden="true"><i /><i /><i /></div>
        <div className="rv-c">
          <p className="rv-lead">{L.brand} {year}</p>
          <h2 className="rv-hero sm">{L.emptyTitle}</h2>
          <p className="rv-sub">{L.emptySub}</p>
          <button type="button" className="rv-btn primary" onClick={close}>{L.back}</button>
        </div>
      </section>
    );
  } else {
    body = secs.map(([id, Cmp], i) => <Cmp key={id} {...p} idx={i} />);
  }

  return createPortal(
    <div className="rv" role="dialog" aria-modal="true" aria-label={`${L.brand} ${year}`}>
      <div className="rv-stars" aria-hidden="true">
        {STARS.map((t, i) => <i key={i} style={{ left: `${t.x}%`, top: `${t.y}%`, animationDelay: `${t.d}s`, "--z": t.z }} />)}
      </div>
      <div className="rv-prog" aria-hidden="true"><i ref={bar} /></div>
      <header className="rv-top">
        <span className="rv-brand">{L.brand} {year}</span>
        {years.length > 1 && (
          <select className="rv-sel" aria-label={L.year} value={year} onChange={(e) => navigate("replayYear", { params: { year: e.target.value } })}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        )}
        <button type="button" className="rv-x" onClick={close} aria-label={L.close}><X size={20} /></button>
      </header>
      {ready && !inSeason && year === new Date().getFullYear() && (
        <p className="rv-note">{L.notSeason(nextSeasonStart().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { day: "numeric", month: "long" }))}</p>
      )}
      {ready && (
        <nav className="rv-dots" aria-label="Replay">
          {secs.map(([id], i) => (
            <button key={id} type="button" className={i === active ? "on" : ""} aria-label={id}
              onClick={() => scroller.current?.querySelector(`#rv-${id}`)?.scrollIntoView({ behavior: "smooth" })} />
          ))}
        </nav>
      )}
      <div className="rv-scroll" ref={scroller} onScroll={onScroll} tabIndex={0}>{body}</div>
    </div>,
    document.body,
  );
}
