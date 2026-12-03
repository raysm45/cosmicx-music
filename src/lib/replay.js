/*
  Cosmicx Replay - lapisan data.

  Dua sumber data:
   1. Log lokal (localStorage) yang dicatat tiap lagu diputar. Ini ringkas (agregat per lagu / bulan / jam / hari)
      sehingga tetap akurat sepanjang tahun, berapa pun batas riwayat di server.
   2. Riwayat server (Api.history) yang berisi played_at. Dipakai kalau totalnya lebih lengkap dari log lokal.

  Replay "musim"-nya muncul tiap tahun: 1 Desember s/d 31 Januari (Januari menampilkan tahun sebelumnya).
*/

const LS_PREFIX = "cosmicx.replay.v1";
const DISMISS_PREFIX = "cosmicx.replay.dismiss";
const MAX_TRACKS = 2500;

/* ---------------------------------------------------------------- musim ---- */

/** Tahun Replay yang sedang "tayang", atau null di luar musim (Des - Jan). */
export function replaySeasonYear(now = new Date()) {
  const m = now.getMonth();
  if (m === 11) return now.getFullYear();
  if (m === 0) return now.getFullYear() - 1;
  return null;
}

/** Tahun yang dibuka tombol /replay tanpa parameter. */
export function defaultReplayYear(now = new Date()) {
  return replaySeasonYear(now) ?? now.getFullYear();
}

/** Tanggal mulai musim berikutnya (untuk hitung mundur di luar musim). */
export function nextSeasonStart(now = new Date()) {
  const y = now.getMonth() === 11 ? now.getFullYear() + 1 : now.getFullYear();
  return new Date(y, 11, 1, 0, 0, 0);
}

export function isReplayDismissed(year) {
  try { return localStorage.getItem(`${DISMISS_PREFIX}.${year}`) === "1"; } catch { return false; }
}
export function dismissReplay(year) {
  try { localStorage.setItem(`${DISMISS_PREFIX}.${year}`, "1"); } catch { /* abaikan */ }
}

/* ------------------------------------------------------------- log lokal ---- */

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function emptyLog(year) {
  return {
    v: 1, year, total: 0, seconds: 0,
    months: Array(12).fill(0), monthSec: Array(12).fill(0), hours: Array(24).fill(0),
    days: {}, tracks: {},
  };
}

function storageKey(userId, year) { return `${LS_PREFIX}.${userId || "guest"}.${year}`; }

const memCache = new Map();
let lastRec = { id: null, at: 0 };

export function loadLocalLog(userId, year) {
  const key = storageKey(userId, year);
  if (memCache.has(key)) return memCache.get(key);
  let log = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1 && parsed.tracks) log = parsed;
    }
  } catch { /* abaikan */ }
  if (!log) log = emptyLog(year);
  memCache.set(key, log);
  return log;
}

function pruneTracks(log) {
  const ids = Object.keys(log.tracks);
  if (ids.length <= MAX_TRACKS) return;
  ids.sort((a, b) => log.tracks[a].n - log.tracks[b].n);
  for (const id of ids.slice(0, ids.length - MAX_TRACKS)) delete log.tracks[id];
}

/** Tambah satu putaran ke log (murni, dipakai juga untuk membangun log dari baris server). */
export function addPlayToLog(log, track, ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return;
  const id = String(track.videoId || track.id || "");
  if (!id) return;
  const dur = Number(track.duration) > 0 ? Number(track.duration) : 0;
  const month = d.getMonth();
  const entry = log.tracks[id] || (log.tracks[id] = {
    id,
    t: track.title || "",
    a: track.artist?.name || track.artistName || "",
    ai: track.artist?.id || null,
    c: track.cover || track.thumbnail || null,
    al: track.album?.title || track.albumTitle || null,
    alid: track.album?.id || track.albumId || null,
    d: dur, x: track.explicit ? 1 : 0, n: 0,
  });
  entry.n += 1;
  if (!entry.d && dur) entry.d = dur;
  if (!entry.c && (track.cover || track.thumbnail)) entry.c = track.cover || track.thumbnail;
  log.total += 1;
  log.seconds += dur || 180; // kalau durasi tidak diketahui, anggap rata-rata 3 menit
  log.months[month] += 1;
  log.monthSec[month] += dur || 180;
  log.hours[d.getHours()] += 1;
  const dk = dayKey(d);
  log.days[dk] = (log.days[dk] || 0) + 1;
}

/** Dicatat dari context.jsx setiap lagu mulai diputar. Aman dipanggil berulang. */
export function recordReplayPlay(track, userId) {
  try {
    if (!track) return;
    const id = String(track.videoId || track.id || "");
    if (!id) return;
    const nowMs = Date.now();
    if (lastRec.id === id && nowMs - lastRec.at < 4000) return; // anti dobel catat
    lastRec = { id, at: nowMs };
    const now = new Date(nowMs);
    const log = loadLocalLog(userId, now.getFullYear());
    addPlayToLog(log, track, now);
    pruneTracks(log);
    localStorage.setItem(storageKey(userId, log.year), JSON.stringify(log));
  } catch { /* penyimpanan penuh / diblokir: abaikan */ }
}

/** Tahun-tahun yang punya log lokal (untuk pemilih tahun). */
export function localReplayYears(userId) {
  const years = new Set();
  try {
    const prefix = `${LS_PREFIX}.${userId || "guest"}.`;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefix)) {
        const y = Number(k.slice(prefix.length));
        if (y > 2000) years.add(y);
      }
    }
  } catch { /* abaikan */ }
  return [...years].sort((a, b) => b - a);
}

/* ----------------------------------------------------- dari riwayat server ---- */

export function logFromServerRows(rows, year) {
  const log = emptyLog(year);
  for (const row of rows || []) {
    const ts = row.played_at ?? row.playedAt ?? row.created_at ?? null;
    if (!ts) continue;
    const d = typeof ts === "number" ? new Date(ts < 1e12 ? ts * 1000 : ts) : new Date(ts);
    if (Number.isNaN(d.getTime()) || d.getFullYear() !== year) continue;
    addPlayToLog(log, {
      videoId: row.video_id || row.videoId, id: row.video_id || row.videoId,
      title: row.title,
      artist: row.artist || (row.artist_name ? { name: row.artist_name } : null),
      cover: row.thumbnail || null,
      album: row.album || (row.album_title ? { id: row.album_id || null, title: row.album_title } : null),
      duration: row.duration, explicit: row.explicit,
    }, d);
  }
  return log;
}

/** Pilih log yang lebih lengkap (lebih banyak putaran). */
export function pickBestLog(local, server) {
  if (server && server.total > (local?.total || 0)) return { log: server, source: "server" };
  return { log: local, source: "local" };
}

/* --------------------------------------------------------------- statistik ---- */

export const HOUR_BUCKETS = [
  { key: "morning", from: 5, to: 11 },
  { key: "afternoon", from: 11, to: 17 },
  { key: "evening", from: 17, to: 22 },
  { key: "night", from: 22, to: 29 }, // 22..04 (dibungkus)
];

function bucketOfHour(h) {
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 17) return "afternoon";
  if (h >= 17 && h < 22) return "evening";
  return "night";
}

function longestStreak(days) {
  const keys = Object.keys(days).sort();
  let best = 0; let cur = 0; let prev = null;
  for (const k of keys) {
    const [y, m, d] = k.split("-").map(Number);
    const t = Date.UTC(y, m - 1, d) / 86400000;
    cur = prev !== null && t - prev === 1 ? cur + 1 : 1;
    if (cur > best) best = cur;
    prev = t;
  }
  return best;
}

export function toPlayable(entry) {
  return {
    id: entry.id, videoId: entry.id, title: entry.t,
    artist: entry.a ? { id: entry.ai || undefined, name: entry.a } : null,
    album: entry.al ? { id: entry.alid || undefined, title: entry.al } : null,
    cover: entry.c || null, duration: entry.d || null, explicit: !!entry.x,
  };
}

export function buildStats(log) {
  if (!log || !log.total) return null;
  const entries = Object.values(log.tracks);
  const byPlays = (a, b) => (b.n - a.n) || ((b.d || 0) - (a.d || 0));

  const topTracks = entries.slice().sort(byPlays).slice(0, 25).map((e) => ({
    id: e.id, title: e.t, artist: e.a, cover: e.c, plays: e.n, entry: e,
  }));

  const artistMap = new Map();
  const albumMap = new Map();
  for (const e of entries) {
    if (e.a) {
      const k = e.a.toLowerCase();
      const a = artistMap.get(k) || { name: e.a, id: e.ai || null, plays: 0, seconds: 0, cover: null, bestN: 0, songs: 0 };
      a.plays += e.n; a.seconds += e.n * (e.d || 180); a.songs += 1;
      if (!a.id && e.ai) a.id = e.ai;
      if (e.c && e.n > a.bestN) { a.cover = e.c; a.bestN = e.n; }
      artistMap.set(k, a);
    }
    if (e.al) {
      const k = `${e.al.toLowerCase()}|${(e.a || "").toLowerCase()}`;
      const al = albumMap.get(k) || { title: e.al, id: e.alid || null, artist: e.a, plays: 0, cover: null, bestN: 0 };
      al.plays += e.n;
      if (!al.id && e.alid) al.id = e.alid;
      if (e.c && e.n > al.bestN) { al.cover = e.c; al.bestN = e.n; }
      albumMap.set(k, al);
    }
  }
  const topArtists = [...artistMap.values()].sort((a, b) => b.plays - a.plays).slice(0, 10);
  const topAlbums = [...albumMap.values()].sort((a, b) => b.plays - a.plays).slice(0, 5);

  const hours = log.hours.slice();
  const buckets = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  hours.forEach((n, h) => { buckets[bucketOfHour(h)] += n; });
  const persona = Object.keys(buckets).sort((a, b) => buckets[b] - buckets[a])[0];
  const peakHour = hours.indexOf(Math.max(...hours));

  const peakMonth = log.months.indexOf(Math.max(...log.months));
  const dayEntries = Object.entries(log.days);
  const topDay = dayEntries.sort((a, b) => b[1] - a[1])[0] || null;

  return {
    year: log.year,
    totalPlays: log.total,
    totalSeconds: log.seconds,
    totalMinutes: Math.round(log.seconds / 60),
    uniqueTracks: entries.length,
    uniqueArtists: artistMap.size,
    topTracks, topArtists, topAlbums,
    months: log.months.map((plays, i) => ({ plays, seconds: log.monthSec[i] })),
    peakMonth,
    hours, buckets, persona, peakHour,
    days: log.days,
    activeDays: dayEntries.length,
    streak: longestStreak(log.days),
    topDay: topDay ? { date: topDay[0], plays: topDay[1] } : null,
  };
}
