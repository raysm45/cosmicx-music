import { ReplayBanner } from "./ReplayBanner.jsx";
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Play, Pause, ChevronLeft, ChevronRight, Clock, Sparkles, Wand2, User, TrendingUp,
  Radio, ListMusic, Disc3, Flame, Heart, Mic,
} from "lucide-react";
import { Api } from "../lib/api.js";
import { usePlayer, useUI } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { filterExplicit, useTrackMenuItems, HoverRail } from "../components.jsx";
import { SmartCover, sizedThumb } from "../lib/brand.jsx";
import { formatDuration } from "../lib/utils.js";
import { readStatic, writeStatic } from "../lib/staticCache.js";
import { pickShelf, shelfItems, shelvesOf, memo, peek } from "../lib/snapshot.js";

/**
 * Home — satu halaman bergaya "Listen Now" dengan 13 bagian tetap dan ujung yang jelas:
 * Top Picks · Recently Played · Made For You · More like · Artists you'll love · Trending everywhere
 * · Stations · Today's Top Hits · Playlists · Trending Artists · Moods & genres · Hot Albums · Top 50.
 * Tidak ada feed tanpa batas.
 */

/* ============================== data ============================== */

/* ---------- Snapshot Home ----------
   Satu request GET /api/home (snapshot server, TTL 1 jam, di-cache CDN) menggantikan 8 request discover.
   Tiap baris punya cadangan: kalau snapshot gagal / rak tidak ada, baris itu memakai jalur lama (/api/discover,
   yang sekarang juga membaca snapshot yang sama), jadi Home tidak pernah kosong. */
const HOME_TTL = 10 * 60 * 1000;

function useHomeSnapshot(region, lang) {
  const key = `home:${region}:${lang}`;
  const [state, setState] = useState(() => {
    const v = peek(key, HOME_TTL);
    return v ? { key, status: "ok", data: v } : { key, status: "loading", data: null };
  });
  useEffect(() => {
    let alive = true;
    const cached = peek(key, HOME_TTL);
    if (cached) { setState({ key, status: "ok", data: cached }); return undefined; }
    setState({ key, status: "loading", data: null });
    memo(key, () => Api.home(region, lang), HOME_TTL)
      .then((data) => { if (alive) setState(data && shelvesOf(data).length ? { key, status: "ok", data } : { key, status: "fail", data: null }); })
      .catch(() => { if (alive) setState({ key, status: "fail", data: null }); });
    return () => { alive = false; };
  }, [key, region, lang]);
  return state.key === key ? state : { key, status: "loading", data: null }; // jangan tampilkan data kategori/region sebelumnya
}

/* Petakan rak snapshot -> baris Home. Nilai null = rak tidak ditemukan (baris pakai jalur lama). */
function mapHome(data) {
  const used = new Set();
  const take = (spec, limit) => {
    const items = shelfItems(pickShelf(data, { ...spec, used }));
    return items.length ? items.slice(0, limit) : null;
  };
  return {
    trending: take({ aliases: ["trending", "top", "chart"], type: "track", nth: 0 }, 50),
    buzz: take({ aliases: ["buzz", "viral", "everywhere"], type: "track", nth: 0 }, 30),
    newMusic: take({ aliases: ["new"], type: "track", nth: 0 }, 24),
    hotAlbums: take({ aliases: ["album"], type: "album", nth: 0 }, 30),
    trendingArtists: take({ aliases: ["artist"], type: "artist", nth: 0 }, 16),
    calmArtists: take({ aliases: ["calm", "chill", "mood"], type: "artist", nth: 0 }, 16),
  };
}

/* snapItems: undefined = snapshot masih dimuat (tunggu) · null = tidak tersedia (jalur lama) · array = pakai ini */
function useDiscoverRow(seed, limit, type, snapItems) {
  const cacheKey = `discover:${seed}:${limit}:${type || ""}`;
  const [items, setItems] = useState(() => (Array.isArray(snapItems) ? snapItems : null));
  useEffect(() => {
    let alive = true;
    if (snapItems === undefined) { setItems(null); return undefined; }
    if (Array.isArray(snapItems)) { setItems(snapItems); return undefined; }
    const saved = readStatic(cacheKey);
    if (saved) { setItems(saved); return undefined; }
    setItems(null);
    Api.discover(seed, 0, limit, type)
      .then((res) => {
        const list = res.items || [];
        if (list.length) writeStatic(cacheKey, list);
        if (alive) setItems(list);
      })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [cacheKey, seed, limit, type, snapItems]);
  return items;
}

/* Rak personal (login): GET /api/home/personal (private, tidak masuk CDN). Tamu/gagal -> jalur lama. */
function usePersonalHome(lang) {
  const { authUser } = useUI();
  const who = authUser ? String(authUser.id ?? authUser.discordId ?? authUser.discord_id ?? "user") : "guest";
  const [state, setState] = useState({ who, status: authUser ? "loading" : "guest", data: null });
  useEffect(() => {
    let alive = true;
    if (!authUser) { setState({ who, status: "guest", data: null }); return undefined; }
    setState({ who, status: "loading", data: null });
    memo(`personal:${who}:${lang}`, () => Api.homePersonal(lang), 60 * 1000)
      .then((data) => { if (alive) setState({ who, status: data && shelvesOf(data).length ? "ok" : "fail", data }); })
      .catch(() => { if (alive) setState({ who, status: "fail", data: null }); });
    return () => { alive = false; };
  }, [who, authUser, lang]);
  return state;
}

function useForYouTyped(type, count, personal) {
  // Per akun, supaya rak "Made For You" satu akun tidak muncul di akun lain.
  const who = personal.who;
  const cacheKey = `foryou:${who}:${type}:${count}`;
  const fromPersonal = useMemo(() => {
    if (personal.status !== "ok") return null;
    const items = shelfItems(pickShelf(personal.data, { aliases: ["foryou", "madefor", "mix", "personal"], type, nth: 0 }));
    return items.length ? items.slice(0, count) : null;
  }, [personal, type, count]);
  const waiting = personal.status === "loading";
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    if (waiting) { setItems(null); return undefined; }
    if (fromPersonal) { setItems(fromPersonal); return undefined; }
    const saved = readStatic(cacheKey);
    if (saved) { setItems(saved); return undefined; }
    setItems(null);
    Api.forYou(`home-${type}-0`, 0, count, type)
      .then((res) => {
        const list = res.items || [];
        if (list.length) writeStatic(cacheKey, list);
        if (alive) setItems(list);
      })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [cacheKey, type, count, waiting, fromPersonal]);
  return items;
}

const MOODS = [
  { key: "pop", slug: "pop", seed: "mood-pop", label: "hpMoodPop", tint: "#8a8a8a" },
  { key: "hiphop", slug: "hip-hop", seed: "mood-hiphop", label: "hpMoodHipHop", tint: "#2a2a2a" },
  { key: "chill", slug: "chill", seed: "mood-chill", label: "hpMoodChill", tint: "#a9c6d6" },
  { key: "workout", slug: "workout", seed: "mood-workout", label: "hpMoodWorkout", tint: "#d0309a" },
  { key: "focus", slug: "focus", seed: "mood-fokus", label: "hpMoodFocus", tint: "#cfd6c2" },
  { key: "throwbacks", slug: "throwbacks", seed: "mood-throwback", label: "hpMoodThrowbacks", tint: "#0e5476" },
];

export const pickCover = (it) => it?.cover || it?.image || it?.thumbnail || null;

/* Cover tile mood: ambil dari indeks kategori server (satu request). Hanya mood yang tidak punya gambar di
   sana yang memakai jalur lama (coba album dulu, lalu lagu); kalau tetap tidak ada, tile memakai cadangan dari data home. */
function useMoodCovers(lang) {
  const [covers, setCovers] = useState({});
  useEffect(() => {
    let alive = true;
    const find = async (seed) => {
      const saved = readStatic(`moodcover:${seed}`);
      if (saved) return saved;
      for (const type of ["album", "track"]) {
        try {
          const res = await Api.discover(seed, 0, 8, type);
          const hit = (res.items || []).map(pickCover).find(Boolean);
          if (hit) { writeStatic(`moodcover:${seed}`, hit); return hit; }
        } catch { /* coba tipe berikutnya */ }
      }
      return null;
    };
    const legacy = (list) => list.forEach((m) => {
      find(m.seed).then((cover) => { if (alive && cover) setCovers((p) => ({ ...p, [m.key]: cover })); });
    });
    memo(`catindex:${lang}`, () => Api.browseCategories(lang), 30 * 60 * 1000)
      .then((res) => {
        const bySlug = new Map((res?.categories || []).map((c) => [c.slug, c]));
        const found = {};
        const missing = [];
        MOODS.forEach((m) => {
          const img = bySlug.get(m.slug)?.image;
          if (img) found[m.key] = img; else missing.push(m);
        });
        if (alive) setCovers(found);
        legacy(missing);
      })
      .catch(() => legacy(MOODS));
    return () => { alive = false; };
  }, [lang]);
  return covers;
}

function isCompleteTrack(tr) {
  return !!(tr && tr.id && tr.title && tr.artist?.name && tr.duration > 0);
}

export function uniqueBy(list, n) {
  const seen = new Set();
  const out = [];
  for (const it of list || []) {
    if (!it || it.id == null || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= n) break;
  }
  return out;
}

function artistLine(list, n = 3) {
  const names = [];
  for (const tr of list || []) {
    const name = tr?.artist?.name;
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= n) break;
  }
  return names.join(", ");
}

function mapHistoryRow(row) {
  return {
    id: row.video_id, videoId: row.video_id, title: row.title,
    artist: row.artist || (row.artist_name ? { name: row.artist_name } : null),
    artists: row.artists || null,
    album: row.album || null,
    cover: row.thumbnail || null, duration: row.duration || null,
    explicit: !!row.explicit,
  };
}

function greetingKey() {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return "hpGreetMorning";
  if (h >= 11 && h < 15) return "hpGreetNoon";
  if (h >= 15 && h < 18) return "hpGreetAfternoon";
  return "hpGreetEvening";
}

/* ============================== potongan UI kecil ============================== */

function ExplicitBadge() {
  return <span className="hp-e" title="Explicit">E</span>;
}

export function SectionHead({ icon: Icon, title, sub, onOpen, seeAllLabel, right = null }) {
  return (
    <div className="hp-head">
      <div className="hp-head-main">
        <div className="hp-head-row">
          <h2 className="hp-h">
            {Icon && <Icon className="hp-h-icon" size={17} strokeWidth={2.2} aria-hidden="true" />}
            {onOpen ? (
              <button type="button" className="hp-h-link" onClick={onOpen}>
                <span>{title}</span><ChevronRight size={16} className="hp-h-chev" aria-hidden="true" />
              </button>
            ) : <span>{title}</span>}
          </h2>
          {onOpen && seeAllLabel && <button type="button" className="hp-seeall" onClick={onOpen}>{seeAllLabel}</button>}
          {right}
        </div>
        {sub && <p className="hp-sub">{sub}</p>}
      </div>
    </div>
  );
}

/* 2 baris yang diisi per baris: 1–7 di atas, 8–14 di bawah (bukan zig-zag) */
function Grid2({ children }) {
  const items = React.Children.toArray(children);
  const cols = Math.ceil(items.length / 2);
  return (
    <div className="hp-grid2">
      {items.map((el, k) => (
        <div key={el.key ?? k} style={{ gridRow: k < cols ? 1 : 2, gridColumn: (k % cols) + 1 }}>{el}</div>
      ))}
    </div>
  );
}

export function Shelf({ children, className = "" }) {
  return <HoverRail className={`hp-rail ${className}`}>{children}</HoverRail>;
}

export function SkelCard({ round = false, count = 1 }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="hp-card" style={{ pointerEvents: "none" }} aria-hidden="true">
          <div className={`hp-art${round ? " round" : ""}`}><div className="cosmicx-skeleton" style={{ width: "100%", height: "100%" }} /></div>
          <div className="cosmicx-skeleton" style={{ height: 12, width: "66%", borderRadius: 6, margin: round ? "12px auto 0" : "12px 0 0" }} />
          <div className="cosmicx-skeleton" style={{ height: 10, width: "42%", borderRadius: 6, margin: round ? "7px auto 0" : "7px 0 0" }} />
        </div>
      ))}
    </>
  );
}

function SkelBig({ count = 3 }) {
  return <>{Array.from({ length: count }).map((_, i) => <div key={i} className="hp-big cosmicx-skeleton" aria-hidden="true" />)}</>;
}

/* ============================== kartu ============================== */

export const TrackCard = React.memo(function TrackCard({ track, list, rank }) {
  const { currentTrack, togglePlay, playList } = usePlayer();
  const { openContextMenu } = useUI();
  const items = useTrackMenuItems(track);
  const isCurrent = !!currentTrack && currentTrack.id === track.id;
  const play = () => {
    if (isCurrent) { togglePlay(); return; }
    const idx = list.findIndex((x) => x.id === track.id);
    playList(list, idx === -1 ? 0 : idx);
  };
  return (
    <div
      className={`hp-card${isCurrent ? " is-current" : ""}`}
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => { if (e.key === "Enter") play(); }}
      onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, items); }}
    >
      <div className="hp-art">
        <SmartCover src={track.cover} seed={track.id + track.title} size={200} radius={0} style={{ width: "100%", height: "100%" }} />
        {rank != null && <span className="hp-rank">{rank}</span>}
      </div>
      <div className="hp-title"><span className="hp-title-t">{track.title}</span>{track.explicit && <ExplicitBadge />}</div>
      <div className="hp-artist">{track.artist?.name || "\u2014"}</div>
    </div>
  );
});

export const AlbumCard = React.memo(function AlbumCard({ album }) {
  const { navigate } = useRouter();
  const open = () => navigate("album", { params: { id: album.id } });
  return (
    <div className="hp-card" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
      <div className="hp-art">
        <SmartCover src={album.cover} seed={"album" + album.id + album.title} size={200} radius={0} style={{ width: "100%", height: "100%" }} />
      </div>
      <div className="hp-title"><span className="hp-title-t">{album.title}</span>{album.explicit && <ExplicitBadge />}</div>
      <div className="hp-artist">{album.artist?.name || album.artistLine || ""}</div>
    </div>
  );
});

export const ArtistCard = React.memo(function ArtistCard({ artist }) {
  const { navigate } = useRouter();
  const open = () => navigate("artist", { params: { id: artist.id } });
  return (
    <div className="hp-card is-artist" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
      <div className="hp-art round">
        <SmartCover src={artist.image} seed={"artist" + artist.id + artist.name} size={200} radius={999} style={{ width: "100%", height: "100%", borderRadius: "50%" }} />
      </div>
      <div className="hp-title center"><span className="hp-title-t">{artist.name}</span></div>
    </div>
  );
});

function PlaylistCard({ playlist }) {
  const { navigate } = useRouter();
  const { t } = useUI();
  const open = () => navigate("playlist", { params: { id: playlist.id } });
  const cover = playlist.cover_thumbnail ?? playlist.songs?.[0]?.cover ?? null;
  return (
    <div className="hp-card" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
      <div className="hp-art">
        <SmartCover src={cover} seed={"pl" + playlist.id} size={200} radius={0} style={{ width: "100%", height: "100%" }} />
      </div>
      <div className="hp-title"><span className="hp-title-t">{playlist.name}</span></div>
      <div className="hp-artist">{t("hpByYou")}</div>
    </div>
  );
}

const STATION_TINTS = [
  "linear-gradient(180deg,#3d2f9f 0%,#5a49c9 100%)",
  "linear-gradient(180deg,#2c7f86 0%,#3fa3a4 100%)",
  "linear-gradient(180deg,#2a7a66 0%,#3a9a86 100%)",
  "linear-gradient(180deg,#5a4189 0%,#8a68b6 100%)",
  "linear-gradient(180deg,#2f8f32 0%,#3fb53f 100%)",
];

function Circles({ images, seed }) {
  return (
    <span className="hp-circles" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className={`c c${i + 1}`}>
          <SmartCover src={images[i]} seed={seed + i} size={160} radius={999} style={{ width: "100%", height: "100%", borderRadius: "50%" }} />
        </span>
      ))}
    </span>
  );
}

function StationCard({ artist, others, index, onPlay }) {
  const { t } = useUI();
  const images = [artist.image, others[0]?.image, others[1]?.image];
  return (
    <div className="hp-card is-station" role="button" tabIndex={0} onClick={onPlay} onKeyDown={(e) => { if (e.key === "Enter") onPlay(); }}>
      <div className="hp-art" style={{ background: STATION_TINTS[index % STATION_TINTS.length] }}>
        <Circles images={images} seed={"st" + artist.id} />
      </div>
      <div className="hp-title big"><span className="hp-title-t">{artist.name} {t("hpSimilarSuffix")}</span></div>
      <div className="hp-artist big">{t("hpRadioStation")}</div>
    </div>
  );
}

/* kartu besar 256×340 */
function BigCard({ label, title, sub, onClick, cover, art = null, className = "", style }) {
  return (
    <div
      className={`hp-big ${className}`}
      style={style}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === "Enter") onClick(); }}
    >
      {cover !== undefined && (
        <>
          <span className="hp-big-bg" style={cover ? { backgroundImage: `url(${JSON.stringify(sizedThumb(cover, 96))})` } : undefined} aria-hidden="true" />
          <span className="hp-big-art" aria-hidden="true">
            <SmartCover src={cover} seed={"big" + title} size={340} radius={0} style={{ width: "100%", height: "100%" }} />
          </span>
        </>
      )}
      {art}
      <span className="hp-big-text">
        <span className="hp-big-label">{label}</span>
        <span className="hp-big-title">{title}</span>
        {sub && <span className="hp-big-sub">{sub}</span>}
      </span>
    </div>
  );
}

function RepeatArt() {
  return (
    <svg className="hp-mix-svg" viewBox="0 0 256 340" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <polygon points="-10,30 190,170 -10,310" fill="#ff6fa3" opacity=".55" />
      <polygon points="30,60 230,170 30,280" fill="#ff3a74" opacity=".9" />
      <polygon points="70,100 262,170 70,240" fill="#e4144f" />
    </svg>
  );
}

/* ============================== halaman ============================== */

function useRailArrows() {
  const ref = useRef(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    setEdge({ start: el.scrollLeft <= 2, end: max <= 2 || el.scrollLeft >= max - 2 });
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [measure]);
  const by = (dir) => { const el = ref.current; if (el) el.scrollBy({ left: dir * el.clientWidth * 0.86, behavior: "smooth" }); };
  return { ref, edge, by, measure };
}

export function HomePage() {
  const { t, settings, authUser, pushToast } = useUI();
  const { history: sessionHistory, playRadio, playList, playlists } = usePlayer();
  const { navigate } = useRouter();
  const [region, setRegion] = useState("global");

  /* ----- riwayat ----- */
  const [savedHistory, setSavedHistory] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!authUser) { setSavedHistory([]); return undefined; }
    Api.history(14)
      .then((rows) => { if (alive) setSavedHistory((rows || []).map(mapHistoryRow)); })
      .catch(() => { if (alive) setSavedHistory([]); });
    return () => { alive = false; };
  }, [authUser]);
  const history = authUser ? savedHistory : sessionHistory;

  /* ----- sumber data ----- */
  // Seed tetap (tanpa tanggal/jam) supaya isi rak tidak berganti-ganti.
  const lang = settings.language === "en" ? "en" : "id";
  const home = useHomeSnapshot(region, lang);
  const personal = usePersonalHome(lang);
  const snap = useMemo(() => {
    if (home.status === "loading") return undefined; // tunggu
    if (home.status === "fail") return null; // semua baris -> jalur lama
    return mapHome(home.data);
  }, [home]);
  const row = (name) => (snap === undefined ? undefined : (snap ? snap[name] : null));
  const trendingRaw = useDiscoverRow(`trending-${region}`, 40, "track", row("trending"));
  const buzzRaw = useDiscoverRow(`buzz-${region}`, 20, "track", row("buzz"));
  const newMusicRaw = useDiscoverRow("new-music", 14, "track", row("newMusic"));
  const hotAlbums = useDiscoverRow(`hot-albums-${region}`, 16, "album", row("hotAlbums"));
  const trendingArtists = useDiscoverRow(`trending-artists-${region}`, 12, "artist", row("trendingArtists"));
  const forYouTracksRaw = useForYouTyped("track", 50, personal);
  const forYouArtistsRaw = useForYouTyped("artist", 16, personal);
  const calmArtists = useDiscoverRow("mood-santai", 12, "artist", row("calmArtists"));
  const moodCoversRaw = useMoodCovers(lang);

  const clean = useCallback((list) => (list === null ? null : filterExplicit(list, settings).filter(isCompleteTrack)), [settings]);
  const trending = useMemo(() => clean(trendingRaw), [clean, trendingRaw]);
  const buzz = useMemo(() => clean(buzzRaw), [clean, buzzRaw]);
  const newMusic = useMemo(() => clean(newMusicRaw), [clean, newMusicRaw]);

  const pool = useMemo(() => {
    const mine = clean(forYouTracksRaw);
    if (mine === null) return null;
    if (mine.length >= 40) return uniqueBy(mine, 50);
    if (trending === null) return null;
    return uniqueBy([...mine, ...trending], 50);
  }, [clean, forYouTracksRaw, trending]);

  const artists = useMemo(() => {
    if (forYouArtistsRaw === null) return null;
    if (forYouArtistsRaw.length >= 10) return uniqueBy(forYouArtistsRaw, 16);
    if (calmArtists === null) return null;
    return uniqueBy([...forYouArtistsRaw, ...calmArtists], 16);
  }, [forYouArtistsRaw, calmArtists]);

  const mix = useMemo(() => (pool ? pool.slice(0, 15) : null), [pool]);
  const moreLike = useMemo(() => {
    if (pool === null) return null;
    const rest = pool.slice(15, 31);
    if (rest.length >= 8) return rest;
    return uniqueBy([...rest, ...(buzz || [])], 16);
  }, [pool, buzz]);
  const onRepeat = useMemo(() => {
    if (history && history.length >= 4) return history;
    return mix ? mix.slice().reverse() : null;
  }, [history, mix]);
  const heavy = useMemo(() => {
    if (!trending) return null;
    const rest = trending.slice(14, 29);
    return rest.length >= 6 ? rest : trending.slice(0, 15);
  }, [trending]);

  const topHits = useMemo(() => (trending ? trending.slice(0, 20) : null), [trending]);
  const top50 = useMemo(() => (trending ? trending.slice(0, 50) : null), [trending]);

  const moodCovers = useMemo(() => {
    const spare = [];
    const seen = new Set();
    for (const list of [hotAlbums, trending, pool, buzz, newMusic, trendingArtists, artists]) {
      for (const it of list || []) {
        const c = pickCover(it);
        if (c && !seen.has(c)) { seen.add(c); spare.push(c); }
      }
    }
    const out = {};
    MOODS.forEach((m, i) => {
      out[m.key] = moodCoversRaw[m.key] || spare[(i * 3) % Math.max(spare.length, 1)] || null;
    });
    return out;
  }, [moodCoversRaw, hotAlbums, trending, pool, buzz, newMusic, trendingArtists, artists]);

  const favArtistName = history?.[0]?.artist?.name || artists?.[0]?.name || mix?.[0]?.artist?.name || "";
  const listenArtistName = history?.[0]?.artist?.name || mix?.[0]?.artist?.name || artists?.[0]?.name || "";

  /* ----- aksi ----- */
  const playTracks = useCallback((list, idx = 0) => {
    if (!list?.length) return;
    playList(list, idx);
  }, [playList]);

  const playStation = useCallback((artist) => {
    const hit = (pool || []).find((tr) => tr.artist?.name === artist.name);
    if (hit) { playRadio(hit); pushToast(t("toastPlayingFullSong")); return; }
    navigate("artist", { params: { id: artist.id } });
  }, [pool, playRadio, pushToast, t, navigate]);

  /* ----- rail Top Picks ----- */
  const picks = useRailArrows();
  const picksReady = trending !== null && mix !== null && artists !== null;
  useEffect(() => { picks.measure(); }, [picksReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const showSongs = settings.showRecommendedSongs !== false;
  const showAlbums = settings.showRecommendedAlbums !== false;
  const showArtists = settings.showRecommendedArtists !== false;
  const showRecent = settings.showJumpBackIn !== false && (history === null || history.length > 0);

  const recent = history === null ? null : history.slice(0, 10);
  const stations = artists ? artists.slice(0, 8) : null;
  const userPlaylists = (playlists || []).slice(0, 12);

  const empty = (list) => Array.isArray(list) && list.length === 0;

  return (
    <div className="cosmicx-view-enter hp">
      <div className="hp-inner">
        {/* ---------- sapaan ---------- */}
        <div className="hp-top">
          <h1 className="hp-greet">{t(greetingKey())}</h1>
          <div className="hp-seg" role="tablist" aria-label="Region">
            <button type="button" role="tab" aria-selected={region === "global"} className={region === "global" ? "on" : ""} onClick={() => setRegion("global")}>{t("hpGlobal")}</button>
            <button type="button" role="tab" aria-selected={region === "local"} className={region === "local" ? "on" : ""} onClick={() => setRegion("local")}>{t("hpLocal")}</button>
          </div>
        </div>

        <ReplayBanner />

        {/* ---------- 1. Top Picks for You ---------- */}
        <section className="hp-section">
          <SectionHead
            title={t("hpTopPicks")}
            right={(
              <span className="hp-arrows">
                <button type="button" className="hp-arrow" onClick={() => picks.by(-1)} disabled={picks.edge.start} aria-label={t("hpPrev")}><ChevronLeft size={16} /></button>
                <button type="button" className="hp-arrow" onClick={() => picks.by(1)} disabled={picks.edge.end} aria-label={t("hpNext")}><ChevronRight size={16} /></button>
              </span>
            )}
          />
          <div className="hp-scroll" ref={picks.ref}>
            {trending === null ? <SkelBig count={1} /> : trending[0] && (
              <BigCard
                label={t("hpNumberOne")}
                title={trending[0].title}
                sub={trending[0].artist?.name}
                cover={trending[0].cover}
                onClick={() => playTracks(trending, 0)}
              />
            )}
            {mix === null ? <SkelBig count={1} /> : mix.length > 0 && (
              <BigCard
                label={t("hpMadeForYouLabel")}
                title={t("hpYourMix")}
                sub={artistLine(mix)}
                cover={mix[0].cover}
                onClick={() => playTracks(mix, 0)}
              />
            )}
            {artists === null ? <SkelBig count={1} /> : artists.length > 0 && (
              <BigCard
                className="is-station"
                style={{ background: STATION_TINTS[0] }}
                label={`${t("hpFeaturing")} ${artists[0].name}`}
                title={`${artists[0].name} ${t("hpSimilarSuffix")}`}
                onClick={() => playStation(artists[0])}
                art={<Circles images={[artists[0].image, artists[1]?.image, artists[2]?.image]} seed={"pick" + artists[0].id} />}
              />
            )}
            <BigCard
              className="is-liked"
              label={t("hpYourLibrary")}
              title={t("hpLikedSongs")}
              sub={t("hpPlaylistWord")}
              onClick={() => navigate("liked")}
              art={<Heart className="hp-liked-heart" size={112} fill="currentColor" strokeWidth={0} aria-hidden="true" />}
            />
            <BigCard
              className="is-party"
              label={t("hpListen")}
              title={t("listeningParties")}
              sub={t("hpPartiesSub")}
              onClick={() => navigate("roomLobby")}
              art={<Mic className="hp-party-mic" size={150} strokeWidth={1.6} aria-hidden="true" />}
            />
          </div>
        </section>

        {/* ---------- 2. Recently Played ---------- */}
        {showRecent && !empty(recent) && (
          <section className="hp-section">
            <SectionHead icon={Clock} title={t("hpRecent")} seeAllLabel={t("hpSeeAll")} onOpen={() => navigate("library")} />
            <Shelf>
              {recent === null ? <SkelCard count={7} /> : recent.map((tr) => <TrackCard key={tr.id} track={tr} list={history} />)}
            </Shelf>
          </section>
        )}

        {/* ---------- 3. Made For You ---------- */}
        {showSongs && !empty(mix) && (
          <section className="hp-section">
            <SectionHead icon={Sparkles} title={t("hpMadeForYou")} sub={t("hpMixesSub")} />
            <Shelf className="is-big">
              {mix === null ? <SkelBig count={4} /> : (
                <>
                  <BigCard label={t("hpMadeForYouLabel")} title={t("hpYourMix")} sub={artistLine(mix)} cover={mix[0].cover} onClick={() => playTracks(mix, 0)} />
                  {!empty(newMusic) && newMusic && (
                    <BigCard
                      className="is-new"
                      label={t("hpMadeForYouLabel")}
                      title={t("hpNewMusicMix")}
                      sub={artistLine(newMusic)}
                      onClick={() => playTracks(newMusic, 0)}
                      art={<span className="hp-mix-word">{t("hpNewMusic").replace(" ", "\n")}</span>}
                    />
                  )}
                  {onRepeat && onRepeat.length > 0 && (
                    <BigCard
                      className="is-repeat"
                      label={t("hpMadeForYouLabel")}
                      title={t("hpOnRepeat")}
                      sub={artistLine(onRepeat)}
                      onClick={() => playTracks(onRepeat, 0)}
                      art={<RepeatArt />}
                    />
                  )}
                  {heavy && heavy.length > 0 && (
                    <BigCard
                      className="is-heavy"
                      label={t("hpMadeForYouLabel")}
                      title={t("hpHeavy")}
                      sub={artistLine(heavy)}
                      onClick={() => playTracks(heavy, 0)}
                      art={<span className="hp-mix-word">{t("hpHeavy").replace(" ", "\n")}</span>}
                    />
                  )}
                </>
              )}
            </Shelf>
          </section>
        )}

        {/* ---------- 4. More like ---------- */}
        {showSongs && !empty(moreLike) && (
          <section className="hp-section">
            <SectionHead
              icon={Wand2}
              title={`${t("hpMoreLike")} ${favArtistName}`.trim()}
              sub={t("hpMoreLikeSub")}
              seeAllLabel={t("hpSeeAll")}
              onOpen={() => navigate("newTrending")}
            />
            <Shelf>
              {moreLike === null ? <SkelCard count={7} /> : (
                <Grid2>
                  {moreLike.map((tr) => <TrackCard key={tr.id} track={tr} list={moreLike} />)}
                </Grid2>
              )}
            </Shelf>
          </section>
        )}

        {/* ---------- 5. Artists you'll love ---------- */}
        {showArtists && !empty(artists) && (
          <section className="hp-section">
            <SectionHead icon={User} title={t("hpArtistsLove")} sub={listenArtistName ? `${t("hpBecauseListen")} ${listenArtistName}` : undefined} />
            <Shelf>
              {artists === null ? <SkelCard count={7} round /> : artists.map((a) => <ArtistCard key={a.id} artist={a} />)}
            </Shelf>
          </section>
        )}

        {/* ---------- 6. Trending everywhere ---------- */}
        {!empty(buzz) && (
          <section className="hp-section">
            <SectionHead
              icon={TrendingUp}
              title={t("hpTrendingEverywhere")}
              sub={t("hpTrendingEverywhereSub")}
              seeAllLabel={t("hpSeeAll")}
              onOpen={() => navigate("newTrending")}
            />
            <Shelf>
              {buzz === null ? <SkelCard count={7} /> : buzz.slice(0, 30).map((tr) => <TrackCard key={tr.id} track={tr} list={buzz} />)}
            </Shelf>
          </section>
        )}

        {/* ---------- 7. Stations for You ---------- */}
        {showArtists && !empty(stations) && (
          <section className="hp-section">
            <SectionHead icon={Radio} title={t("hpStations")} sub={t("hpStationsSub")} />
            <Shelf>
              {stations === null ? <SkelCard count={5} /> : stations.map((a, i) => {
                const others = artists.filter((x) => x.id !== a.id);
                return <StationCard key={a.id} artist={a} others={others.slice(i % 3, (i % 3) + 2).concat(others)} index={i} onPlay={() => playStation(a)} />;
              })}
            </Shelf>
          </section>
        )}

        {/* ---------- 8. Today's Top Hits ---------- */}
        {!empty(topHits) && (
          <section className="hp-section">
            <SectionHead icon={TrendingUp} title={t("hpTopHits")} sub={t("hpTopHitsSub")} />
            <Shelf>
              {topHits === null ? <SkelCard count={7} /> : (
                <Grid2>
                  {topHits.map((tr, i) => <TrackCard key={tr.id} track={tr} list={topHits} rank={i + 1} />)}
                </Grid2>
              )}
            </Shelf>
          </section>
        )}

        {/* ---------- 9. Playlists ---------- */}
        {userPlaylists.length > 0 && (
          <section className="hp-section">
            <SectionHead icon={ListMusic} title={t("hpPlaylists")} sub={t("hpPlaylistsSub")} seeAllLabel={t("hpSeeAll")} onOpen={() => navigate("library")} />
            <Shelf>
              {userPlaylists.map((p) => <PlaylistCard key={p.id} playlist={p} />)}
            </Shelf>
          </section>
        )}

        {/* ---------- 10. Trending Artists ---------- */}
        {showArtists && !empty(trendingArtists) && (
          <section className="hp-section">
            <SectionHead icon={Radio} title={t("hpTrendingArtists")} seeAllLabel={t("hpSeeAll")} onOpen={() => navigate("newTrending")} />
            <Shelf>
              {trendingArtists === null ? <SkelCard count={7} round /> : trendingArtists.map((a) => <ArtistCard key={a.id} artist={a} />)}
            </Shelf>
          </section>
        )}

        {/* ---------- 11. Browse moods & genres ---------- */}
        <section className="hp-section">
          <SectionHead title={t("hpBrowse")} />
          <div className="hp-moods">
            {MOODS.map((m) => (
              <button key={m.key} type="button" className="hp-mood" style={{ background: m.tint }} onClick={() => navigate("category", { params: { slug: m.slug } })}>
                {moodCovers[m.key] && (
                  <span className="hp-mood-art" aria-hidden="true">
                    <SmartCover src={moodCovers[m.key]} seed={"mood" + m.key} size={420} radius={0} style={{ width: "100%", height: "100%" }} />
                  </span>
                )}
                <span className="hp-mood-scrim" aria-hidden="true" />
                <span className="hp-mood-label">{t(m.label)}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ---------- 12. Hot Albums ---------- */}
        {showAlbums && !empty(hotAlbums) && (
          <section className="hp-section">
            <SectionHead icon={Disc3} title={t("hpHotAlbums")} seeAllLabel={t("hpSeeAll")} onOpen={() => navigate("bestAlbums")} />
            <Shelf>
              {hotAlbums === null ? <SkelCard count={7} /> : (
                <Grid2>
                  {hotAlbums.map((a) => <AlbumCard key={a.id} album={a} />)}
                </Grid2>
              )}
            </Shelf>
          </section>
        )}

        {/* ---------- 13. Top 50 ---------- */}
        {!empty(top50) && (
          <section className="hp-section hp-last">
            <SectionHead
              icon={Flame}
              title={`${t("hpTop50")} ${region === "global" ? t("hpGlobal") : t("hpLocal")}`}
              right={top50 && top50.length > 0 && (
                <button type="button" className="hp-playall" onClick={() => playTracks(top50, 0)}>
                  <Play size={13} fill="currentColor" /> {t("hpPlayAll")}
                </button>
              )}
            />
            <div className="hp-list">
              {top50 === null
                ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="hp-row" style={{ pointerEvents: "none" }}><span className="cosmicx-skeleton" style={{ height: 14, width: "40%", borderRadius: 6 }} /></div>)
                : top50.map((tr, i) => <Top50Row key={tr.id} track={tr} index={i} list={top50} />)}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function Top50Row({ track, index, list }) {
  const { currentTrack, togglePlay, playList } = usePlayer();
  const { openContextMenu } = useUI();
  const items = useTrackMenuItems(track);
  const isCurrent = !!currentTrack && currentTrack.id === track.id;
  const play = () => { if (isCurrent) { togglePlay(); return; } playList(list, index); };
  return (
    <div
      className={`hp-row${isCurrent ? " is-current" : ""}`}
      role="button"
      tabIndex={0}
      onClick={play}
      onKeyDown={(e) => { if (e.key === "Enter") play(); }}
      onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, items); }}
    >
      <span className="hp-row-n">{index + 1}</span>
      <span className="hp-row-meta">
        <span className="hp-row-t">{track.title}</span>
        <span className="hp-row-a">{track.explicit && <ExplicitBadge />}{track.artist?.name || "\u2014"}</span>
      </span>
      <span className="hp-row-d">{formatDuration(track.duration)}</span>
    </div>
  );
}
