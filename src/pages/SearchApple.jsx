import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Search, Play, Pause, MoreHorizontal, X, RotateCcw, RotateCw, Maximize, Minimize, Volume2, VolumeX } from "lucide-react";
import { Api } from "../lib/api.js";
import { memo } from "../lib/snapshot.js";
import { useUI, usePlayer } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { SmartCover } from "../lib/brand.jsx";
import { useTrackMenuItems } from "../components.jsx";
import { loadArtistProfile } from "../lib/artistProfile.js";
import { isRelevantArtistMatch } from "../lib/utils.js";

function artistLine(track) {
  const list = track.artists?.length ? track.artists : (track.artist ? [track.artist] : []);
  return list.map((a) => (typeof a === "string" ? a : a?.name)).filter(Boolean).join(", ");
}

// Judul section ala Apple Music: teks tebal + chevron kecil. Kalau onMore ada, seluruh judul bisa diklik.
export function AppleSection({ title, onMore, children }) {
  return (
    <section className="sa-section">
      {onMore ? (
        <button type="button" className="sa-title is-link" onClick={onMore}>
          <span>{title}</span>
          <ChevronRight size={18} />
        </button>
      ) : (
        <h2 className="sa-title"><span>{title}</span></h2>
      )}
      {children}
    </section>
  );
}

// Kartu "Top Results": thumbnail kiri, judul + "Jenis · Artis" di kanan. item = { type: "song" | "album" | "artist", data }
export function TopResultCard({ item }) {
  const { settings, t } = useUI();
  const { navigate } = useRouter();
  const { currentTrack, isPlaying, togglePlay, playRadio } = usePlayer();
  const en = settings.language === "en";
  const { type, data } = item;

  const isSong = type === "song";
  const isArtist = type === "artist";
  const isCurrent = isSong && currentTrack && currentTrack.id === data.id;

  const kindLabel = isSong ? (en ? "Song" : "Lagu") : isArtist ? t("artistLabel") : "Album";
  const subtitle = isSong
    ? artistLine(data)
    : isArtist
      ? ""
      : (data.artist?.name || data.artistLine || "");

  const title = isArtist ? data.name : data.title;
  const cover = isArtist ? data.image : data.cover;
  const seed = (isArtist ? "artist" : isSong ? "" : "album") + (data.id || "") + (title || "");

  const open = () => {
    if (isSong) {
      if (isCurrent) togglePlay();
      else playRadio(data, { type: "search" });
    } else if (isArtist) {
      navigate("artist", { params: { id: data.id || data.name } });
    } else {
      navigate("album", { params: { id: data.id } });
    }
  };

  return (
    <div
      className={`sa-top-card${isCurrent ? " is-current" : ""}`}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
    >
      <span className={`sa-top-art${isArtist ? " is-round" : ""}`}>
        <SmartCover src={cover} seed={seed} size={120} radius={isArtist ? 999 : 8} style={{ width: "100%", height: "100%" }} />
        {isSong && (
          <span className="sa-top-play">{isCurrent && isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</span>
        )}
      </span>
      <span className="sa-top-meta">
        <span className="sa-top-title">
          {data.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
          {title}
        </span>
        <span className="sa-top-sub">{kindLabel}{subtitle ? ` \u00b7 ${subtitle}` : ""}</span>
      </span>
    </div>
  );
}

// Artis bulat dengan nama di bawah (section Artists).
export function ArtistCircle({ artist }) {
  const { navigate } = useRouter();
  const open = () => navigate("artist", { params: { id: artist.id || artist.name } });
  return (
    <div
      className="sa-artist"
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") open(); }}
    >
      <span className="sa-artist-art">
        <SmartCover src={artist.image} seed={"artist" + (artist.id || artist.name)} size={160} radius={999} style={{ width: "100%", height: "100%" }} />
      </span>
      <span className="sa-artist-name">{artist.name}</span>
    </div>
  );
}

// Satu baris lagu ringkas (section Songs): cover kecil, judul, artis, dan menu "...".
export function SongCell({ track }) {
  const { openContextMenu, t } = useUI();
  const { currentTrack, isPlaying, togglePlay, playRadio } = usePlayer();
  const items = useTrackMenuItems(track);
  const isCurrent = currentTrack && currentTrack.id === track.id;

  const play = () => {
    if (isCurrent) togglePlay();
    else playRadio(track, { type: "search" });
  };
  const menu = (e) => { e.preventDefault(); e.stopPropagation(); openContextMenu(e.clientX, e.clientY, items); };

  return (
    <div className={`sa-song${isCurrent ? " is-current" : ""}`} onContextMenu={menu}>
      <button type="button" className="sa-song-thumb" onClick={play} aria-label={isCurrent && isPlaying ? t("pause") : t("play")}>
        <SmartCover src={track.cover} seed={track.id + track.title} size={44} radius={6} style={{ width: "100%", height: "100%" }} />
        <span className="sa-song-hover">{isCurrent && isPlaying ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</span>
      </button>
      <div className="sa-song-meta" onClick={play}>
        <span className="sa-song-title">
          <span className="txt">{track.title}</span>
          {track.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
        </span>
        <span className="sa-song-artist">{artistLine(track) || "\u2014"}</span>
      </div>
      <button type="button" className="sa-song-more" onClick={menu} aria-label={t("menuMore")}>
        <MoreHorizontal size={16} />
      </button>
    </div>
  );
}

// Kartu album / playlist polos ala Apple Music: cover persegi, judul, lalu baris kecil di bawahnya.
// Tombol play kecil muncul di kiri bawah cover saat hover (bukan bulatan besar).
export function AppleCard({ kind = "album", item }) {
  const { navigate } = useRouter();
  const { playList } = usePlayer();
  const { settings } = useUI();
  const en = settings.language === "en";

  const title = item.title || item.name || "";
  const cover = item.cover || item.thumbnail || null;
  const sub = kind === "playlist"
    ? (item.owner?.name || item.owner || item.author?.name || item.author || item.curator || (en ? "Playlist" : "Playlist"))
    : [item.artist?.name || item.artistLine || "", item.releaseDate ? String(item.releaseDate).slice(0, 4) : ""].filter(Boolean).join(" \u00b7 ");

  const open = () => navigate(kind === "playlist" ? "playlist" : "album", { params: { id: item.id } });
  const playAll = async (e) => {
    e.stopPropagation();
    try {
      const full = kind === "playlist" ? await Api.ytPlaylist(item.id) : await Api.album(item.id);
      const tracks = full?.tracks || full?.songs;
      if (tracks?.length) playList(tracks, 0);
    } catch { /* abaikan */ }
  };

  return (
    <div className="sa-card" role="button" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
      <span className="sa-card-art">
        <SmartCover src={cover} seed={kind + (item.id || "") + title} size={240} radius={8} style={{ width: "100%", height: "100%" }} />
        <span className="sa-card-shade" />
        <button type="button" className="sa-card-play" onClick={playAll} aria-label={en ? "Play" : "Putar"}>
          <Play size={16} fill="currentColor" />
        </button>
        <span className="sa-card-more" aria-hidden="true"><MoreHorizontal size={15} /></span>
      </span>
      <span className="sa-card-title">
        <span className="txt">{title}</span>
        {item.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
      </span>
      {sub ? <span className="sa-card-sub">{sub}</span> : null}
    </div>
  );
}

// Kartu video 16:9 (section Music Videos).
export function VideoCard({ video, onOpen }) {
  const { settings } = useUI();
  const en = settings.language === "en";
  return (
    <div className="sa-vcard" role="button" tabIndex={0} onClick={() => onOpen(video)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(video); }}>
      <span className="sa-vcard-art">
        <SmartCover src={video.cover} seed={"mv" + video.id + video.title} size={320} radius={8} style={{ width: "100%", height: "100%" }} />
        <span className="sa-card-shade" />
        <span className="sa-card-play" aria-label={en ? "Play video" : "Putar video"}><Play size={16} fill="currentColor" /></span>
      </span>
      <span className="sa-card-title">
        <span className="txt">{video.title}</span>
        {video.explicit && <span className="cosmicx-explicit-badge" title="Explicit">E</span>}
      </span>
      {video.artistName ? <span className="sa-card-sub">{video.artistName}</span> : null}
    </div>
  );
}

function fmtTime(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}

// Player video layar penuh ala Apple Music: latar hitam, tombol X kiri atas, judul + progress + kontrol di bawah.
export function AppleVideoPlayer({ video, onClose }) {
  const { settings, t } = useUI();
  const { isPlaying: audioPlaying, togglePlay: toggleAudio } = usePlayer();
  const en = settings.language === "en";
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const hideTimer = useRef(null);
  const playingRef = useRef(false);
  const pausedAudioRef = useRef(false);

  const [src, setSrc] = useState(null);
  const [streamType, setStreamType] = useState("mp4");
  const [status, setStatus] = useState("loading");
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [hidden, setHidden] = useState(false);

  const vId = video?.videoId || video?.id || null;

  const markPlaying = useCallback((v) => { playingRef.current = v; setPlaying(v); }, []);
  const poke = useCallback(() => {
    setHidden(false);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => { if (playingRef.current) setHidden(true); }, 2600);
  }, []);

  // Hentikan audio utama selama video diputar, lanjutkan lagi waktu ditutup.
  useEffect(() => {
    if (audioPlaying) { pausedAudioRef.current = true; toggleAudio(); }
    document.body.classList.add("cosmicx-video-open");
    const onKey = (e) => {
      if (e.key === "Escape" && !document.fullscreenElement) onClose?.();
      if (e.key === " ") { e.preventDefault(); togglePlay(); }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("cosmicx-video-open");
      clearTimeout(hideTimer.current);
      if (hlsRef.current) { hlsRef.current.destroy(); hlsRef.current = null; }
      if (videoRef.current) { videoRef.current.pause(); videoRef.current.removeAttribute("src"); }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    onClose?.();
    if (pausedAudioRef.current) { pausedAudioRef.current = false; setTimeout(() => toggleAudio(), 0); }
  };

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!vId) { setStatus("error"); return undefined; }
    let alive = true;
    setStatus("loading");
    Api.musicVideoStream(vId)
      .then(({ url, type }) => { if (alive) { setSrc(url); setStreamType(type); setStatus("ready"); } })
      .catch(() => { if (alive) setStatus("error"); });
    return () => { alive = false; };
  }, [vId]);

  useEffect(() => {
    const el = videoRef.current;
    if (status !== "ready" || !src || !el) return undefined;
    let cancelled = false;
    const tryPlay = () => {
      const pr = el.play();
      if (pr?.then) pr.then(() => !cancelled && markPlaying(true)).catch(() => !cancelled && markPlaying(false));
    };
    if (streamType === "hls") {
      let hls = null;
      import("hls.js").then((mod) => {
        if (cancelled) return;
        const Hls = mod.default || mod;
        if (!Hls.isSupported()) { setStatus("error"); return; }
        hls = new Hls({ enableWorker: true, backBufferLength: 60 });
        hlsRef.current = hls;
        hls.loadSource(src);
        hls.attachMedia(el);
        hls.on(Hls.Events.MANIFEST_PARSED, () => !cancelled && tryPlay());
        hls.on(Hls.Events.ERROR, (_e, d) => { if (d?.fatal && !cancelled) setStatus("error"); });
      }).catch(() => !cancelled && setStatus("error"));
      return () => { cancelled = true; if (hls) { hls.destroy(); hlsRef.current = null; } };
    }
    el.src = src;
    tryPlay();
    return () => { cancelled = true; };
  }, [status, src, streamType, markPlaying]);

  function togglePlay() {
    const el = videoRef.current;
    if (!el || el.readyState === 0) return;
    if (el.paused) el.play().catch(() => {}); else el.pause();
  }
  const skip = (d) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    el.currentTime = Math.min(Math.max(el.currentTime + d, 0), el.duration);
  };
  const seek = (e) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration)) return;
    const v = Number(e.target.value) || 0;
    el.currentTime = v;
    setCurrent(v);
  };
  const changeVolume = (e) => {
    const v = Number(e.target.value);
    const el = videoRef.current;
    setVolume(v);
    if (el) { el.volume = v; el.muted = v === 0; }
    setMuted(v === 0);
  };
  const toggleMute = () => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else stageRef.current?.requestFullscreen?.().catch(() => {});
  };

  const label = en ? "MUSIC VIDEO" : "VIDEO MUSIK";
  const heading = [video.title, video.artistName].filter(Boolean).join(" \u00b7 ");
  const pct = duration > 0 ? (current / duration) * 100 : 0;

  return createPortal(
    <div className={`sa-vp${hidden ? " is-idle" : ""}`} ref={stageRef} onMouseMove={poke} onTouchStart={poke} role="dialog" aria-modal="true" aria-label={video.title}>
      <video
        ref={videoRef}
        className="sa-vp-video"
        poster={video.cover || undefined}
        playsInline
        onClick={togglePlay}
        onPlay={() => { markPlaying(true); poke(); }}
        onPause={() => { markPlaying(false); setHidden(false); }}
        onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime || 0)}
        onLoadedMetadata={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onDurationChange={(e) => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onEnded={() => markPlaying(false)}
      />

      <button type="button" className="sa-vp-close" onClick={close} aria-label={t("close")}><X size={14} strokeWidth={3} /></button>

      {status === "loading" && <div className="sa-vp-msg"><span className="sa-vp-spin" /></div>}
      {status === "error" && <div className="sa-vp-msg">{t("videoUnavailable")}</div>}

      <div className="sa-vp-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="sa-vp-label">{label}</div>
        <div className="sa-vp-title">{heading}</div>

        <div className="sa-vp-progress">
          <span className="sa-vp-time">{fmtTime(current)}</span>
          <div className="sa-vp-bar">
            <div className="sa-vp-bar-fill" style={{ width: `${pct}%` }} />
            <div className="sa-vp-bar-knob" style={{ left: `${pct}%` }} />
            <input type="range" min={0} max={duration > 0 ? duration : 0} step={0.1} value={Math.min(current, duration || 0)} onChange={seek} disabled={!duration} aria-label="Seek" />
          </div>
          <span className="sa-vp-time">-{fmtTime(Math.max(duration - current, 0))}</span>
        </div>

        <div className="sa-vp-controls">
          <div className="sa-vp-left">
            <button type="button" className="sa-vp-btn" onClick={toggleMute} aria-label={muted ? t("unmute") : t("mute")}>
              {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input className="sa-vp-vol" type="range" min={0} max={1} step={0.02} value={muted ? 0 : volume} onChange={changeVolume} aria-label="Volume" />
          </div>
          <div className="sa-vp-center">
            <button type="button" className="sa-vp-btn sa-vp-skip" onClick={() => skip(-10)} aria-label="-10s"><RotateCcw size={22} /><i>10</i></button>
            <button type="button" className="sa-vp-btn sa-vp-main" onClick={togglePlay} aria-label={playing ? t("pause") : t("play")}>
              {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
            </button>
            <button type="button" className="sa-vp-btn sa-vp-skip" onClick={() => skip(10)} aria-label="+10s"><RotateCw size={22} /><i>10</i></button>
          </div>
          <div className="sa-vp-right">
            <button type="button" className="sa-vp-btn" onClick={toggleFullscreen} aria-label={fullscreen ? t("exitFullscreen") : t("fullscreen")}>
              {fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ---------- Halaman awal pencarian (sebelum mengetik) ----------

// Kategori browse. Warna diambil dari tile Apple Music; q = kata kunci yang dicari (default: label).
export const BROWSE_CATEGORIES = [
  { label: "Holiday", artist: "Mariah Carey", color: "#b7263c", q: "holiday songs" },
  { label: "Hits", artist: "Post Malone", color: "#e5b500" },
  { label: "Pop", artist: "Sabrina Carpenter", color: "#f75c89" },
  { label: "Hip-Hop", artist: "Kendrick Lamar", color: "#628df1" },
  { label: "Country", artist: "Morgan Wallen", color: "#de8418" },
  { label: "Dance", artist: "Dua Lipa", color: "#00b96d" },
  { label: "Rock", artist: "Foo Fighters", color: "#eb5d3b" },
  { label: "R&B", artist: "SZA", color: "#9374de" },
  { label: "New Releases", artist: "Taylor Swift", labelId: "Rilis Baru", color: "#ff0140", q: "new releases", qId: "rilis baru" },
  { label: "Dangdut", artist: "Denny Caknan", color: "#c9711a" },
  { label: "Latin", artist: "Bad Bunny", color: "#f03982" },
  { label: "Urbano Latino", artist: "Feid", color: "#ee3783" },
  { label: "Pop Latino", artist: "Shakira", color: "#f55987" },
  { label: "K-Pop", artist: "BLACKPINK", color: "#f75c89" },
  { label: "Classic Rock", artist: "Led Zeppelin", color: "#ee5f3d" },
  { label: "Hard Rock", artist: "AC/DC", color: "#ee5f3d" },
  { label: "Punk", artist: "Green Day", color: "#ed512b" },
  { label: "Metal", artist: "Metallica", color: "#f0444a" },
  { label: "Oldies", artist: "Elvis Presley", color: "#e7a201" },
  { label: "Americana", artist: "Zach Bryan", color: "#de8418" },
  { label: "M\u00fasica Mexicana", artist: "Peso Pluma", color: "#ce8700" },
  { label: "Charts", artist: "The Weeknd", labelId: "Tangga Lagu", color: "#828117", q: "top charts", qId: "tangga lagu" },
  { label: "Alternative", artist: "Radiohead", color: "#c7bc01" },
  { label: "Acoustic", artist: "Ed Sheeran", labelId: "Akustik", color: "#b2bf00", q: "acoustic", qId: "akustik" },
  { label: "Afrobeats", artist: "Burna Boy", color: "#8fbd00" },
  { label: "Reggae", artist: "Bob Marley", color: "#68b712" },
  { label: "Worldwide", artist: "Angelique Kidjo", color: "#009736", q: "world music" },
  { label: "Kids", artist: "Cocomelon", color: "#21b747", q: "kids songs" },
  { label: "Family", artist: "Raffi", color: "#22b948", q: "family songs" },
  { label: "Electronic", artist: "Daft Punk", color: "#01be78" },
  { label: "DJ Mixes", artist: "Calvin Harris", color: "#01be78", q: "dj mix" },
  { label: "Indie", artist: "Phoebe Bridgers", color: "#01ba99" },
  { label: "Christian", artist: "Hillsong Worship", color: "#01adb1" },
  { label: "Gospel", artist: "Kirk Franklin", color: "#01adb1" },
  { label: "Jazz", artist: "Miles Davis", color: "#00a9cd" },
  { label: "Blues", artist: "B.B. King", color: "#2099db" },
  { label: "Music Videos", artist: "Michael Jackson", labelId: "Video Musik", color: "#4c59e6", q: "music video", qId: "video musik" },
  { label: "Soul/Funk", artist: "James Brown", color: "#8280ee", q: "soul funk" },
  { label: "Classical", artist: "Ludwig van Beethoven", labelId: "Klasik", color: "#b663d8", q: "classical", qId: "klasik" },
  { label: "Film, TV & Stage", artist: "Hans Zimmer", color: "#ac74eb", q: "film soundtrack" },
  { label: "Anime", artist: "LiSA", color: "#ac74eb" },
  { label: "Alpha Women", artist: "Beyonc\u00e9", color: "#9932d0", q: "women in music" },
  { label: "Essentials", artist: "Queen", color: "#a33f95" },
];

// Satu kartu "Recently Searched": thumbnail kecil, judul, dan baris kecil di bawahnya.
export function RecentCard({ item, onOpen }) {
  return (
    <button type="button" className="sa-recent-card" onClick={() => onOpen(item.query)}>
      <span className="sa-recent-thumb">
        {item.thumb
          ? <SmartCover src={item.thumb} seed={item.query + item.title} size={80} radius={4} style={{ width: "100%", height: "100%" }} />
          : <Search size={16} />}
      </span>
      <span className="sa-recent-meta">
        <span className="sa-recent-title">{item.title}</span>
        <span className="sa-recent-sub">{item.sub}</span>
      </span>
    </button>
  );
}

// ---- Foto tile kategori: diambil dari data artis app sendiri, dimuat malas, di-cache di localStorage ----
const CAT_IMG_KEY = "sa-cat-img-v1";
let catStore = null;
function readCatStore() {
  if (catStore) return catStore;
  try { catStore = JSON.parse(localStorage.getItem(CAT_IMG_KEY) || "{}") || {}; } catch { catStore = {}; }
  return catStore;
}
function writeCatStore() { try { localStorage.setItem(CAT_IMG_KEY, JSON.stringify(catStore)); } catch { /* penuh / diblokir */ } }

const catQueue = [];
const catWaiting = new Map();
let catActive = 0;
function pumpCat() {
  while (catActive < 4 && catQueue.length) {
    const job = catQueue.shift();
    catActive++;
    job().finally(() => { catActive--; pumpCat(); });
  }
}
const catFailed = new Set();

function withTimeout(promise, ms = 8000) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);
}
function pickImage(o) {
  return o?.image || o?.avatar || o?.banner || o?.thumbnail || o?.cover || null;
}

// Urutan: artistQuick (cepat) -> profil artis -> hasil pencarian (cover lagu teratas, pasti ada gambarnya).
async function resolveCategoryImage(name) {
  try {
    const a = await withTimeout(Api.artistQuick(name));
    if (a && isRelevantArtistMatch(a.name, name)) { const u = pickImage(a); if (u) return u; }
  } catch { /* lanjut */ }
  try {
    const prof = await withTimeout(loadArtistProfile({ name }));
    const u = pickImage(prof);
    if (u) return u;
  } catch { /* lanjut */ }
  try {
    const res = await withTimeout(Api.search(name));
    if (res) {
      const hit = (res.artists || []).find((x) => isRelevantArtistMatch(x?.name, name) && pickImage(x));
      if (hit) return pickImage(hit);
      const song = res.find?.((x) => x?.cover || x?.thumbnail);
      if (song) return song.cover || song.thumbnail;
    }
  } catch { /* tanpa gambar */ }
  return null;
}

function fetchCategoryImage(name) {
  const store = readCatStore();
  if (store[name]) return Promise.resolve(store[name]);
  if (catFailed.has(name)) return Promise.resolve(null);
  if (catWaiting.has(name)) return catWaiting.get(name);
  const p = new Promise((resolve) => {
    catQueue.push(async () => {
      const url = await resolveCategoryImage(name);
      if (url) { catStore[name] = url; writeCatStore(); } else { catFailed.add(name); }
      catWaiting.delete(name);
      resolve(url);
    });
    pumpCat();
  });
  catWaiting.set(name, p);
  return p;
}

/* Indeks kategori dari server: satu request berisi gambar semua kategori, jadi tile tidak lagi
   memicu 3 request upstream per kategori. Dipakai dulu; jalur lama (useCategoryImage) hanya untuk
   kategori yang tidak ada di indeks atau kalau server gagal. */
function loadCategoryIndex(lang) {
  return memo(`catindex:${lang}`, () => Api.browseCategories(lang), 30 * 60 * 1000)
    .then((res) => {
      const m = new Map();
      for (const c of res?.categories || []) if (c?.slug) m.set(c.slug, c);
      return m.size ? m : null;
    })
    .catch(() => null);
}
export function useCategoryIndex(lang = "en") {
  const [state, setState] = useState({ ready: false, map: null });
  useEffect(() => {
    let alive = true;
    loadCategoryIndex(lang).then((map) => { if (alive) setState({ ready: true, map }); });
    return () => { alive = false; };
  }, [lang]);
  return state;
}

export function useCategoryImage(name) {
  const ref = useRef(null);
  const [url, setUrl] = useState(() => (name ? readCatStore()[name] || null : null));
  useEffect(() => {
    if (url || !name) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    let cancelled = false;
    const load = () => fetchCategoryImage(name).then((u) => { if (!cancelled && u) setUrl(u); });
    if (typeof IntersectionObserver === "undefined") { load(); return () => { cancelled = true; }; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); load(); }
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [name, url]);
  const drop = () => { if (name && catStore) { delete catStore[name]; writeCatStore(); } setUrl(null); };
  return { ref, url, drop };
}

// Tile kategori berwarna (16:9) dengan foto duotone di kanan dan nama di kiri bawah.
// Slug URL untuk halaman kategori: "R&B" -> "r-b", "Música Mexicana" -> "musica-mexicana".
export function categorySlug(label) {
  return String(label || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Kategori mood yang dipakai di Home (tidak tampil di grid pencarian).
export const MOOD_CATEGORIES = [
  { label: "Chill", labelId: "Santai", artist: "Billie Eilish", color: "#5f9bbd", q: "chill songs", qId: "lagu santai" },
  { label: "Workout", labelId: "Olahraga", artist: "David Guetta", color: "#d0309a", q: "workout songs", qId: "lagu olahraga" },
  { label: "Focus", labelId: "Fokus", artist: "Ludovico Einaudi", color: "#3f9f87", q: "focus music", qId: "musik fokus" },
  { label: "Throwbacks", labelId: "Nostalgia", artist: "Backstreet Boys", color: "#0e5476", q: "throwback hits", qId: "lagu nostalgia" },
];

export function findCategory(slug) {
  return [...BROWSE_CATEGORIES, ...MOOD_CATEGORIES].find((c) => categorySlug(c.label) === slug) || null;
}

export function CategoryTile({ cat, onOpen, en }) {
  const label = en ? cat.label : (cat.labelId || cat.label);
  const q = (en ? cat.q : (cat.qId || cat.q)) || label;
  // cat.img (opsional) = gambar sendiri, mis. "/categories/pop.jpg" di folder public; kalau ada, tidak perlu fetch.
  // Urutan: cat.img -> gambar dari indeks server -> (hanya jika keduanya tidak ada) pencarian lama.
  const { ready, map } = useCategoryIndex(en ? "en" : "id");
  const idxImg = map?.get(categorySlug(cat.label))?.image || null;
  const { ref, url: fetched, drop } = useCategoryImage(cat.img || idxImg || !ready ? null : cat.artist);
  const url = cat.img || idxImg || fetched;
  return (
    <button ref={ref} type="button" className={`sa-cat${url ? " has-img" : ""}`} style={{ "--cat": cat.color }} onClick={() => onOpen(q, cat)}>
      {url && (
        <img
          className="sa-cat-img"
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={drop}
        />
      )}
      <span className="sa-cat-label">{label}</span>
    </button>
  );
}
