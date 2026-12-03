import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Play, Pause, RefreshCw, Heart, MoreHorizontal, Radio, Search as SearchIcon } from "lucide-react";
import { Api } from "../lib/api.js";
import { usePlayer, useUI } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { CardTrack, CardAlbum, CardArtist, filterExplicit, useTrackMenuItems, HoverRail, MarqueeText } from "../components.jsx";
import { FeedTabs } from "./FeedPages.jsx";
import { SmartCover, sizedThumb } from "../lib/brand.jsx";
import { DonationBanner } from "../DonationBanner.jsx";
import { formatDuration } from "../lib/utils.js";

/**
 * Home "Listen Now" — satu layar yang punya ujung.
 *   Sapaan → Pilihan (kartu besar) → Terakhir diputar → Lagu (kolom 4 baris)
 *   → Album → Artist → Listening Parties → Donasi → penutup.
 * Tidak ada feed tanpa batas: semua rak berisi jumlah item tetap, lalu halaman selesai.
 */

const GREETING = {
  morning: { title: "greetMorningTitle", sub: "greetMorningSub" },
  noon: { title: "greetNoonTitle", sub: "greetNoonSub" },
  afternoon: { title: "greetAfternoonTitle", sub: "greetAfternoonSub" },
  evening: { title: "greetEveningTitle", sub: "greetEveningSub" },
  night: { title: "greetNightTitle", sub: "greetNightSub" },
};

function greetingKeys() {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return GREETING.morning;
  if (h >= 11 && h < 15) return GREETING.noon;
  if (h >= 15 && h < 18) return GREETING.afternoon;
  if (h >= 18 && h < 23) return GREETING.evening;
  return GREETING.night;
}

function useDiscoverRow(seed, limit = 12, type = null, enabled = true) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    if (!enabled) { setItems(null); return; }
    let alive = true;
    setItems(null);
    Api.discover(seed, 0, limit, type).then((res) => { if (alive) setItems(res.items || []); }).catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [seed, limit, type, enabled]);
  return items;
}

const RECO_COUNT = 9;
const RECO_TRACK_COUNT = 12;
const RECO_TRACK_FETCH = 30;
const SONG_COL_SIZE = 4;
const HERO_ALBUMS = 3;
const RECENT_COUNT = 10;

function isCompleteTrack(tr) {
  return !!(tr && tr.id && tr.title && tr.artist?.name && tr.duration > 0);
}

function fillTo(primary, extra, n = RECO_COUNT) {
  const seen = new Set();
  const out = [];
  for (const it of [...(primary || []), ...(extra || [])]) {
    if (!it || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
    if (out.length >= n) break;
  }
  return out;
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function useForYouTyped(type, count, nonce) {
  const { authUser } = useUI();
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    setItems(null);
    Api.forYou(`home-${type}-${nonce}`, 0, count, type)
      .then((res) => { if (alive) setItems(res.items || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; };
  }, [authUser, type, count, nonce]);
  return items;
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

/* ---------- skeleton ---------- */
function SkelHero({ count = 3 }) {
  return <>{Array.from({ length: count }).map((_, i) => <div key={i} className="ln-hero cosmicx-skeleton" aria-hidden="true" />)}</>;
}

function SkelCard({ round = false }) {
  return (
    <div className="cosmicx-card" style={{ pointerEvents: "none" }} aria-hidden="true">
      <div className={`art-wrap${round ? " round" : ""}`}><div className="cosmicx-skeleton" style={{ width: "100%", height: "100%" }} /></div>
      <div className="cosmicx-skeleton" style={{ height: 12, width: "68%", borderRadius: 6, margin: round ? "0 auto" : 0 }} />
      <div className="cosmicx-skeleton" style={{ height: 10, width: "44%", borderRadius: 6, marginTop: 7, marginLeft: round ? "auto" : 0, marginRight: round ? "auto" : 0 }} />
    </div>
  );
}

function SkelShelf({ count = 6, round = false }) {
  return <>{Array.from({ length: count }).map((_, i) => <SkelCard key={i} round={round} />)}</>;
}

function SkelSongColumn() {
  return (
    <div className="ln-songcol" aria-hidden="true">
      {Array.from({ length: SONG_COL_SIZE }).map((_, i) => (
        <div key={i} className="cosmicx-songlist-row" style={{ pointerEvents: "none" }}>
          <span className="cover"><div className="cosmicx-skeleton" style={{ width: "100%", height: "100%" }} /></span>
          <span className="meta">
            <span className="cosmicx-skeleton" style={{ height: 12, width: "62%", borderRadius: 6 }} />
            <span className="cosmicx-skeleton" style={{ height: 10, width: "40%", borderRadius: 6, marginTop: 5 }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/* ---------- baris lagu (dipakai di kolom) ---------- */
function SongListRow({ track, list, eager = false }) {
  const { currentTrack, togglePlay, playList, liked, toggleLike } = usePlayer();
  const { openContextMenu, t } = useUI();
  const isCurrent = currentTrack && currentTrack.id === track.id;
  const isLiked = liked.has(String(track.videoId || track.id));
  const items = useTrackMenuItems(track);
  const handlePlay = () => {
    if (isCurrent) { togglePlay(); return; }
    const idx = list.findIndex((x) => x.id === track.id);
    playList(list, idx === -1 ? 0 : idx);
  };
  return (
    <div
      className={`cosmicx-songlist-row ${isCurrent ? "current" : ""}`}
      onClick={handlePlay}
      onContextMenu={(e) => { e.preventDefault(); openContextMenu(e.clientX, e.clientY, items); }}
    >
      <span className="cover">
        <SmartCover src={track.cover} seed={track.id + track.title} size={96} radius={8} priority={eager} style={{ width: "100%", height: "100%" }} />
      </span>
      <span className="meta">
        <MarqueeText
          as="span"
          className="t"
          text={track.title}
          prefix={track.explicit ? <span className="cosmicx-explicit-badge" title="Explicit">E</span> : null}
        />
        <span className="a">{track.artist?.name || "\u2014"}</span>
      </span>
      <span className="acts">
        <button className="cosmicx-icon-btn sm" onClick={(e) => { e.stopPropagation(); openContextMenu(e.clientX, e.clientY, items); }} aria-label={t("menuMore")}><MoreHorizontal size={16} /></button>
        <button className={`cosmicx-icon-btn sm ${isLiked ? "active" : ""}`} onClick={(e) => { e.stopPropagation(); toggleLike(track); }} aria-label={t("like")}><Heart size={16} fill={isLiked ? "currentColor" : "none"} /></button>
      </span>
      <span className="dur font-mono">{formatDuration(track.duration)}</span>
    </div>
  );
}

/* ---------- kartu besar "Pilihan" ---------- */
function HeroCard({ cover, seed, title, sub, icon = null, playing, playLabel, onOpen, onPlay, priority = false }) {
  return (
    <div
      className={`ln-hero${playing ? " is-playing" : ""}`}
      role="link"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
    >
      <span className="ln-hero-art">
        <SmartCover src={cover} seed={seed} size={340} radius={0} priority={priority} style={{ width: "100%", height: "100%" }} />
      </span>
      <span className="ln-hero-scrim" aria-hidden="true" />
      {icon && <span className="ln-hero-icon" aria-hidden="true">{icon}</span>}
      <span className="ln-hero-text">
        <span className="ln-hero-title">{title}</span>
        <span className="ln-hero-sub">{sub}</span>
      </span>
      <button
        type="button"
        className="ln-hero-play"
        aria-label={playLabel}
        onClick={(e) => { e.stopPropagation(); onPlay(e); }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {playing ? <Pause size={18} /> : <Play size={18} />}
      </button>
    </div>
  );
}

function AlbumHero({ album, priority }) {
  const { navigate } = useRouter();
  const { t } = useUI();
  const { currentTrack, isPlaying, togglePlay, playList } = usePlayer();
  const isCurrent = !!currentTrack?.album?.id && String(currentTrack.album.id) === String(album.id);
  const play = useCallback(async () => {
    if (isCurrent) { togglePlay(); return; }
    try {
      const full = await Api.album(album.id);
      if (full?.tracks?.length) playList(full.tracks, 0);
    } catch { /* diam: kartu tetap bisa dibuka lewat klik */ }
  }, [album.id, isCurrent, togglePlay, playList]);
  return (
    <HeroCard
      cover={album.cover}
      seed={"album" + album.id + album.title}
      title={album.title}
      sub={album.artist?.name || album.artistLine || ""}
      playing={isCurrent && isPlaying}
      playLabel={t("lnPlay")}
      onOpen={() => navigate("album", { params: { id: album.id } })}
      onPlay={play}
      priority={priority}
    />
  );
}

function RadioHero({ tracks, onStart }) {
  const { t } = useUI();
  const first = tracks[0];
  const names = [];
  for (const tr of tracks) {
    const n = tr.artist?.name;
    if (n && !names.includes(n)) names.push(n);
    if (names.length === 3) break;
  }
  return (
    <HeroCard
      cover={first.cover}
      seed={"radio" + first.id + first.title}
      title={t("lnRadioTitle")}
      sub={names.join(", ")}
      icon={<Radio size={16} />}
      playing={false}
      playLabel={t("lnPlay")}
      onOpen={onStart}
      onPlay={onStart}
      priority
    />
  );
}

function Shelf({ title, children }) {
  return (
    <section className="ln-section">
      <h2 className="ln-h">{title}</h2>
      {children}
    </section>
  );
}

export function HomePage() {
  const { t, settings, authUser, pushToast } = useUI();
  const greet = useMemo(greetingKeys, []);
  const { history: sessionHistory, playRadio, currentTrack } = usePlayer();
  const { navigate } = useRouter();
  const [savedHistory, setSavedHistory] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!authUser) { setSavedHistory([]); return; }
    Api.history(12)
      .then((rows) => { if (alive) setSavedHistory((rows || []).map(mapHistoryRow)); })
      .catch(() => { if (alive) setSavedHistory([]); });
    return () => { alive = false; };
  }, [authUser]);
  const playedHistory = authUser ? savedHistory : sessionHistory;
  const nothingPlayed = !playedHistory || playedHistory.length === 0;

  const [trendingSeed, setTrendingSeed] = useState("trending-" + new Date().toDateString());
  const [albumSeed, setAlbumSeed] = useState("fresh-" + Math.floor(Date.now() / 3600000));
  const [recoNonce, setRecoNonce] = useState(0);
  const [albumNonce, setAlbumNonce] = useState(0);
  const trending = useDiscoverRow(trendingSeed, RECO_TRACK_FETCH, "track");
  const fresh = useDiscoverRow(albumSeed, 12, "album");
  const moodCalm = useDiscoverRow("mood-santai", 12, "artist");
  const forYouAlbumsRaw = useForYouTyped("album", RECO_COUNT, `${recoNonce}-${albumNonce}`);
  const forYouArtistsRaw = useForYouTyped("artist", RECO_COUNT, recoNonce);
  const forYouTracksRaw = useForYouTyped("track", RECO_TRACK_FETCH, recoNonce);

  const recoTracks = useMemo(() => {
    if (forYouTracksRaw === null) return null;
    const mine = filterExplicit(forYouTracksRaw, settings);
    const mineOk = mine.filter(isCompleteTrack);
    if (mineOk.length >= RECO_TRACK_COUNT) return fillTo(mineOk, null, RECO_TRACK_COUNT);
    if (trending === null) return null;
    const pop = filterExplicit(trending, settings);
    const strict = fillTo(mineOk, pop.filter(isCompleteTrack), RECO_TRACK_COUNT);
    if (strict.length >= RECO_TRACK_COUNT) return strict;
    return fillTo(strict, [...mine, ...pop], RECO_TRACK_COUNT);
  }, [forYouTracksRaw, trending, settings]);
  const recoAlbums = useMemo(() => {
    if (forYouAlbumsRaw === null) return null;
    const own = fillTo(forYouAlbumsRaw, null);
    if (own.length >= RECO_COUNT) return own;
    if (fresh === null) return null;
    return fillTo(own, fresh);
  }, [forYouAlbumsRaw, fresh]);
  const recoArtists = useMemo(() => {
    if (forYouArtistsRaw === null) return null;
    const own = fillTo(forYouArtistsRaw, null);
    if (own.length >= RECO_COUNT) return own;
    if (moodCalm === null) return null;
    return fillTo(own, moodCalm);
  }, [forYouArtistsRaw, moodCalm]);

  const bgCover = currentTrack?.cover || (!nothingPlayed && playedHistory[0]?.cover) || null;

  const startRadio = useCallback(() => {
    if (!recoTracks?.length) return;
    playRadio(recoTracks[0]);
    pushToast(t("toastPlayingFullSong"));
  }, [recoTracks, playRadio, pushToast, t]);

  const refreshAll = () => {
    setRecoNonce((n) => n + 1);
    setAlbumNonce((n) => n + 1);
    setTrendingSeed("trending-" + Date.now());
    setAlbumSeed("fresh-" + Date.now());
    document.getElementById("cosmicx-content-scroll")?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const showSongs = settings.showRecommendedSongs !== false;
  const showAlbums = settings.showRecommendedAlbums !== false;
  const showArtists = settings.showRecommendedArtists !== false;
  const showRecent = settings.showJumpBackIn !== false && (playedHistory === null || playedHistory.length > 0);

  const heroAlbums = showAlbums && recoAlbums ? recoAlbums.slice(0, HERO_ALBUMS) : [];
  const shelfAlbums = recoAlbums ? recoAlbums.slice(HERO_ALBUMS) : null;
  const heroLoading = recoTracks === null || (showAlbums && recoAlbums === null);
  const heroEmpty = !heroLoading && !recoTracks?.length && heroAlbums.length === 0;

  const recent = playedHistory === null ? null : playedHistory.slice(0, RECENT_COUNT);
  const songColumns = recoTracks ? chunk(recoTracks, SONG_COL_SIZE) : null;

  return (
    <div className="cosmicx-view-enter cosmicx-home ln-home">
      {bgCover && <div className="cosmicx-home-bg" style={{ backgroundImage: `url(${sizedThumb(bgCover, 160)})` }} aria-hidden="true" />}
      <div className="cosmicx-home-inner">
        <header className="ln-head">
          <div className="ln-head-text">
            <h1 className="ln-title">{t(greet.title)}</h1>
            <p className="ln-sub">{nothingPlayed ? t("homeWelcomeEmpty") : t(greet.sub)}</p>
          </div>
          <FeedTabs active="home" />
        </header>

        {!heroEmpty && (
          <section className="ln-section ln-hero-sec" aria-label={t("tabHome")}>
            <HoverRail className="ln-rail-hero">
              {heroLoading ? <SkelHero /> : (
                <>
                  {recoTracks?.length > 0 && <RadioHero tracks={recoTracks} onStart={startRadio} />}
                  {heroAlbums.map((a, i) => <AlbumHero key={a.id} album={a} priority={i < 2} />)}
                </>
              )}
            </HoverRail>
          </section>
        )}

        {showRecent && (recent === null || recent.length > 0) && (
          <Shelf title={t("rowContinueListening")}>
            <HoverRail>
              {recent === null
                ? <SkelShelf count={6} />
                : recent.map((tr) => <CardTrack key={tr.id} track={tr} list={playedHistory} />)}
            </HoverRail>
          </Shelf>
        )}

        {showSongs && (recoTracks === null || recoTracks.length > 0) && (
          <Shelf title={t("lnSongs")}>
            <HoverRail className="ln-rail-songs">
              {songColumns === null
                ? <><SkelSongColumn /><SkelSongColumn /><SkelSongColumn /></>
                : songColumns.map((col, ci) => (
                  <div key={ci} className="ln-songcol">
                    {col.map((tr) => <SongListRow key={tr.id} track={tr} list={recoTracks} eager={ci === 0} />)}
                  </div>
                ))}
            </HoverRail>
          </Shelf>
        )}

        {showAlbums && (shelfAlbums === null || shelfAlbums.length > 0) && (
          <Shelf title={t("lnAlbums")}>
            <HoverRail>
              {shelfAlbums === null
                ? <SkelShelf count={6} />
                : shelfAlbums.map((a) => <CardAlbum key={a.id} album={a} />)}
            </HoverRail>
          </Shelf>
        )}

        {showArtists && (recoArtists === null || recoArtists.length > 0) && (
          <Shelf title={t("lnArtists")}>
            <HoverRail className="ln-rail-artists">
              {recoArtists === null
                ? <SkelShelf count={6} round />
                : recoArtists.map((a) => <CardArtist key={a.id} artist={a} />)}
            </HoverRail>
          </Shelf>
        )}

        <section className="ln-section ln-party">
          <div className="ln-party-text">
            <h2 className="ln-h">{t("listeningParties")}</h2>
            <p>{t("partiesSub")}</p>
          </div>
          <div className="ln-party-acts">
            <button type="button" className="cosmicx-btn-primary" onClick={() => navigate("roomLobby")}>{t("createRoom")}</button>
            <button type="button" className="cosmicx-btn-ghost" onClick={() => navigate("roomLobby")}>{t("joinRoom")}</button>
          </div>
        </section>

        <section className="ln-section ln-donate">
          <DonationBanner />
        </section>

        <footer className="ln-end">
          <span className="ln-end-rule" aria-hidden="true" />
          <h3 className="ln-end-title">{t("lnEndTitle")}</h3>
          <p className="ln-end-sub">{t("lnEndSub")}</p>
          <div className="ln-end-acts">
            <button type="button" className="cosmicx-btn-ghost" onClick={refreshAll}><RefreshCw size={15} /> {t("lnRefresh")}</button>
            <button type="button" className="cosmicx-btn-primary" onClick={() => navigate("search")}><SearchIcon size={15} /> {t("lnSearchMore")}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
