import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Music2 } from "lucide-react";
import { Api } from "../lib/api.js";
import { usePlayer, useUI } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { filterExplicit } from "../components.jsx";
import { SmartCover } from "../lib/brand.jsx";
import { readStatic, writeStatic } from "../lib/staticCache.js";
import { pickShelf, shelfItems, shelvesOf, heroImage, memo, peek, tagItems } from "../lib/snapshot.js";
import { VideoCard, AppleVideoPlayer, findCategory, useCategoryImage, useCategoryIndex } from "./SearchApple.jsx";
import { TrackCard, AlbumCard, ArtistCard, SectionHead, Shelf, SkelCard, pickCover, uniqueBy } from "./HomePage.jsx";

/**
 * Halaman kategori (bukan hasil pencarian): banner besar + deretan rak.
 * Sumber data: GET /api/browse/category/:slug (satu request, snapshot server) + /decade/:key.
 * Kalau endpoint itu gagal (slug tak dikenal, server belum siap) halaman jatuh ke jalur lama
 * berbasis pencarian, jadi tidak pernah kosong.
 * Playlists · Featured Tracks · New Releases · Artists · Essential Albums · Hits by Decade · Music Videos · Chill
 */

/* ---------- pencarian statis ---------- */
// Hasil tiap query disimpan sekali (localStorage) dan dipakai terus, jadi isi kategori tidak berubah.
const searchCache = new Map();
const KEEP = 30;
function packResult(r) {
  const songs = Array.from(r || []).slice(0, KEEP);
  return {
    songs,
    artists: (r.artists || []).slice(0, KEEP),
    albums: (r.albums || []).slice(0, KEEP),
    videos: (r.videos || []).slice(0, KEEP),
    playlists: (r.playlists || []).slice(0, KEEP),
    top: r.top || null,
    nextCursor: r.nextCursor ?? null,
  };
}
function unpackResult(d) {
  const out = Array.isArray(d.songs) ? [...d.songs] : [];
  out.artists = d.artists || [];
  out.albums = d.albums || [];
  out.videos = d.videos || [];
  out.playlists = d.playlists || [];
  out.top = d.top || null;
  out.nextCursor = d.nextCursor ?? null;
  return out;
}
function runSearch(q) {
  if (!searchCache.has(q)) {
    const saved = readStatic(`search:${q}`);
    if (saved) {
      searchCache.set(q, Promise.resolve(unpackResult(saved)));
    } else {
      searchCache.set(q, Api.search(q).then((r) => r || null).catch(() => null).then((r) => {
        if (!r) { searchCache.delete(q); return r; }
        const packed = packResult(r);
        const hasAny = packed.songs.length || packed.artists.length || packed.albums.length || packed.videos.length || packed.playlists.length;
        if (hasAny) writeStatic(`search:${q}`, packed);
        return unpackResult(packed);
      }));
    }
  }
  return searchCache.get(q);
}

/* ---------- normalisasi hasil ---------- */
function normTrack(s) {
  const id = s?.id || s?.videoId;
  if (!id) return null;
  const artist = s.artistObj || (typeof s.artist === "string" ? { name: s.artist } : s.artist) || null;
  if (!s.title || !artist?.name) return null;
  return { ...s, id, videoId: s.videoId || id, artist, cover: pickCover(s), explicit: !!s.explicit };
}
function normAlbum(a) {
  const id = a?.id || a?.browseId;
  if (!id || !a.title) return null;
  const artist = a.artist && typeof a.artist === "object" ? a.artist : (a.artist ? { name: a.artist } : null);
  return { ...a, id, cover: pickCover(a), artist };
}
function normArtist(a) {
  const id = a?.id || a?.browseId || a?.name;
  if (!id || !a.name) return null;
  return { ...a, id, image: a.image || a.thumbnail || a.cover || null };
}
function normPlaylist(p) {
  const id = p?.id || p?.playlistId || p?.browseId;
  if (!id) return null;
  return { ...p, id, title: p.title || p.name || "", cover: pickCover(p) };
}
function normVideo(v) {
  const id = v?.videoId || v?.id;
  if (!id) return null;
  const artistName = typeof v.artist === "string" ? v.artist : (v.artist?.name || v.artists?.[0]?.name || v.author?.name || (typeof v.author === "string" ? v.author : "") || "");
  return {
    ...v, id, videoId: id, title: v.title || "", cover: v.thumbnail || v.cover || null,
    artist: typeof v.artist === "string" ? { name: v.artist } : (v.artist || (artistName ? { name: artistName } : null)),
    artistName, explicit: !!v.explicit,
  };
}
const compact = (list, fn) => (Array.isArray(list) ? list.map(fn).filter(Boolean) : []);

const pickSongs = (res) => compact(Array.from(res || []), normTrack);
const pickPlaylists = (res) => compact(res?.playlists, normPlaylist);
const pickAlbums = (res) => compact(res?.albums, normAlbum);
const pickArtists = (res) => compact(res?.artists, normArtist);
const pickVideos = (res) => compact(res?.videos, normVideo);

function useBucket(query, pick, enabled = true) {
  const [items, setItems] = useState(null);
  useEffect(() => {
    let alive = true;
    setItems(null);
    if (!enabled) return undefined;
    runSearch(query).then((res) => { if (alive) setItems(res ? pick(res) : []); });
    return () => { alive = false; };
  }, [query, pick, enabled]);
  return items;
}

/* ---------- snapshot kategori ---------- */
const CAT_TTL = 10 * 60 * 1000;
function useCategorySnapshot(slug, lang) {
  const key = `cat:${slug}:${lang}`;
  const [state, setState] = useState(() => {
    const v = peek(key, CAT_TTL);
    return v ? { key, status: "ok", data: v } : { key, status: "loading", data: null };
  });
  useEffect(() => {
    let alive = true;
    const cached = peek(key, CAT_TTL);
    if (cached) { setState({ key, status: "ok", data: cached }); return undefined; }
    setState({ key, status: "loading", data: null });
    memo(key, () => Api.browseCategory(slug, lang), CAT_TTL)
      .then((data) => { if (alive) setState(data && shelvesOf(data).length ? { key, status: "ok", data } : { key, status: "fail", data: null }); })
      .catch(() => { if (alive) setState({ key, status: "fail", data: null }); });
    return () => { alive = false; };
  }, [key, slug, lang]);
  return state.key === key ? state : { key, status: "loading", data: null }; // jangan tampilkan data kategori/region sebelumnya
}

/* ---------- kartu & bagian ---------- */
function PlaylistCard({ playlist }) {
  const { navigate } = useRouter();
  const { t } = useUI();
  const open = () => navigate("playlist", { params: { id: playlist.id } });
  const sub = playlist.owner?.name || playlist.owner || playlist.author?.name || playlist.author || playlist.curator || t("hpPlaylistWord");
  return (
    <div className="hp-card" role="link" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === "Enter") open(); }}>
      <div className="hp-art">
        <SmartCover src={playlist.cover} seed={"pl" + playlist.id + playlist.title} size={200} radius={0} style={{ width: "100%", height: "100%" }} />
      </div>
      <div className="hp-title"><span className="hp-title-t">{playlist.title}</span></div>
      <div className="hp-artist">{typeof sub === "string" ? sub : t("hpPlaylistWord")}</div>
    </div>
  );
}

const DECADES = [
  { k: "50s", y: "1950s" }, { k: "60s", y: "1960s" }, { k: "70s", y: "1970s" }, { k: "80s", y: "1980s" },
  { k: "90s", y: "1990s" }, { k: "00s", y: "2000s" }, { k: "10s", y: "2010s" }, { k: "20s", y: "2020s" },
];

function DecadeCard({ decade, label, q, slug, lang, snapshot }) {
  const { playList } = usePlayer();
  const { pushToast, t } = useUI();
  const [busy, setBusy] = useState(false);
  const play = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      let list = [];
      if (snapshot) {
        try {
          const r = await Api.browseDecade(slug, decade.k, lang);
          list = uniqueBy(compact(tagItems(r?.tracks, "track"), normTrack), 30);
        } catch { /* jatuh ke pencarian */ }
      }
      if (!list.length) {
        const res = await runSearch(`${q} ${decade.y} hits`);
        list = uniqueBy(pickSongs(res), 30);
      }
      if (list.length) { pushToast(`${t("hpMoodPlaying")} ${label} ${decade.k}`); playList(list, 0); }
    } finally { setBusy(false); }
  }, [busy, q, decade, label, slug, lang, snapshot, playList, pushToast, t]);
  return (
    <div className="hp-card" role="button" tabIndex={0} onClick={play} onKeyDown={(e) => { if (e.key === "Enter") play(); }}>
      <div className="hp-art cp-decade">
        <span className="cp-decade-top">{label} {t("cpHits")}</span>
        <span className="cp-decade-n">{decade.k}</span>
      </div>
      <div className="hp-title"><span className="hp-title-t">{`'${decade.k} ${label} ${t("cpHits")}`}</span></div>
      <div className="hp-artist">{label}</div>
    </div>
  );
}

function Section({ title, items, skeleton = 7, round = false, children }) {
  if (Array.isArray(items) && items.length === 0) return null;
  return (
    <section className="hp-section cp-section">
      <SectionHead title={title} />
      <Shelf>{items === null ? <SkelCard count={skeleton} round={round} /> : children}</Shelf>
    </section>
  );
}

function Hero({ cat, label, fallback, wait = false, slug, lang }) {
  const { t } = useUI();
  const { ready, map } = useCategoryIndex(lang);
  const idxImg = map?.get(slug)?.image || null;
  const { ref, url, drop } = useCategoryImage(cat.img || idxImg || wait || !ready ? null : cat.artist);
  const img = cat.img || idxImg || url || fallback || null;
  return (
    <div ref={ref} className={`cp-hero${img ? " has-img" : ""}`} style={{ "--cat": cat.color }}>
      {img && <img className="cp-hero-img" src={img} alt="" referrerPolicy="no-referrer" onError={drop} />}
      <span className="cp-hero-tint" aria-hidden="true" />
      <span className="cp-hero-scrim" aria-hidden="true" />
      <div className="cp-hero-text">
        <span className="cp-chip"><Music2 size={12} aria-hidden="true" />{t("cpGenre")}</span>
        <h1 className="cp-hero-title">{label}</h1>
      </div>
    </div>
  );
}

function titleCase(slug) {
  return String(slug || "").split("-").filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

export function CategoryPage() {
  const { params } = useRouter();
  const { t, settings } = useUI();
  const en = settings.language === "en";
  const slug = params.slug || "";

  const cat = useMemo(() => findCategory(slug) || { label: titleCase(slug), artist: titleCase(slug), color: "#6b6b70" }, [slug]);
  const label = en ? cat.label : (cat.labelId || cat.label);
  const q = (en ? cat.q : (cat.qId || cat.q)) || label;
  const isChill = slug === "chill";

  const [video, setVideo] = useState(null);

  const lang = en ? "en" : "id";
  const snap = useCategorySnapshot(slug, lang);
  const legacy = snap.status === "fail"; // jalur lama hanya jika snapshot gagal

  const fromSnap = useMemo(() => {
    if (snap.status !== "ok") return null;
    const d = snap.data;
    const used = new Set();
    const get = (spec, pick) => compact(shelfItems(pickShelf(d, { ...spec, used })), pick);
    // Urutan penting: rak ber-alias dipilih dulu, baru cadangan berdasarkan type.
    const chill = get({ aliases: ["chill", "mellow"] }, normTrack);
    const playlists = get({ aliases: ["playlist"], type: "playlist" }, normPlaylist);
    const featured = get({ aliases: ["featured", "hits", "tracks"], type: "track" }, normTrack);
    const releases = get({ aliases: ["newrelease", "new"], type: "album", nth: 0 }, normAlbum);
    const essentials = get({ aliases: ["essential", "best"], type: "album", nth: 0 }, normAlbum);
    const artists = get({ aliases: ["artist"], type: "artist" }, normArtist);
    const videos = get({ aliases: ["video"], type: "video" }, normVideo);
    return { chill, playlists, featured, releases, essentials, artists, videos };
  }, [snap]);

  const playlistsL = useBucket(`${q} playlist`, pickPlaylists, legacy);
  const featuredL = useBucket(`${q} hits`, pickSongs, legacy);
  const newReleasesL = useBucket(`${q} new releases`, pickAlbums, legacy);
  const artistsL = useBucket(`${q} artists`, pickArtists, legacy);
  const essentialL = useBucket(`${q} best albums`, pickAlbums, legacy);
  const videosL = useBucket(`${q} official music video`, pickVideos, legacy);
  const chillL = useBucket(isChill ? `${q} mellow` : `${q} chill`, pickSongs, legacy);

  const playlists = fromSnap ? fromSnap.playlists : playlistsL;
  const featuredRaw = fromSnap ? fromSnap.featured : featuredL;
  const newReleases = fromSnap ? fromSnap.releases : newReleasesL;
  const artists = fromSnap ? fromSnap.artists : artistsL;
  const essentialRaw = fromSnap ? fromSnap.essentials : essentialL;
  const videosRaw = fromSnap ? fromSnap.videos : videosL;
  const chillRaw = fromSnap ? fromSnap.chill : chillL;
  const heroImg = snap.status === "ok" ? heroImage(snap.data) : null;
  const heroCat = useMemo(() => (heroImg ? { ...cat, img: heroImg } : cat), [cat, heroImg]);

  const featured = useMemo(() => (featuredRaw === null ? null : uniqueBy(filterExplicit(featuredRaw, settings), 14)), [featuredRaw, settings]);
  const chill = useMemo(() => {
    if (chillRaw === null) return null;
    const seen = new Set((featured || []).map((x) => x.id));
    return uniqueBy(filterExplicit(chillRaw, settings).filter((x) => !seen.has(x.id)), 14);
  }, [chillRaw, featured, settings]);
  const releases = useMemo(() => (newReleases === null ? null : uniqueBy(newReleases, 14)), [newReleases]);
  const essentials = useMemo(() => {
    if (essentialRaw === null) return null;
    const seen = new Set((releases || []).map((x) => x.id));
    return uniqueBy(essentialRaw.filter((x) => !seen.has(x.id)), 14);
  }, [essentialRaw, releases]);
  const videos = useMemo(() => (videosRaw === null ? null : uniqueBy(videosRaw, 12)), [videosRaw]);

  useEffect(() => { document.getElementById("cosmicx-content-scroll")?.scrollTo({ top: 0 }); }, [slug]);

  return (
    <div className="cosmicx-view-enter hp cp" key={slug} style={{ "--cat": cat.color }}>
      <div className="hp-inner">
        <Hero cat={heroCat} label={label} wait={snap.status === "loading"} slug={slug} lang={lang} fallback={artists?.[0]?.image || featured?.[0]?.cover || releases?.[0]?.cover || null} />

        <Section title={t("cpPlaylists")} items={playlists}>
          {playlists && playlists.slice(0, 14).map((p) => <PlaylistCard key={p.id} playlist={p} />)}
        </Section>

        <Section title={t("cpFeatured")} items={featured}>
          {featured && featured.map((tr) => <TrackCard key={tr.id} track={tr} list={featured} />)}
        </Section>

        <Section title={t("cpNewReleases")} items={releases}>
          {releases && releases.map((a) => <AlbumCard key={a.id} album={a} />)}
        </Section>

        <Section title={t("cpArtists")} items={artists} round>
          {artists && artists.slice(0, 14).map((a) => <ArtistCard key={a.id} artist={a} />)}
        </Section>

        <Section title={t("cpEssentialAlbums")} items={essentials}>
          {essentials && essentials.map((a) => <AlbumCard key={a.id} album={a} />)}
        </Section>

        <section className="hp-section cp-section">
          <SectionHead title={t("cpDecades")} />
          <Shelf>{DECADES.map((d) => <DecadeCard key={d.k} decade={d} label={label} q={q} slug={slug} lang={lang} snapshot={snap.status === "ok"} />)}</Shelf>
        </section>

        <Section title={t("cpVideos")} items={videos} skeleton={4}>
          {videos && videos.map((v) => <VideoCard key={v.id} video={v} onOpen={setVideo} />)}
        </Section>

        {!isChill && (
          <Section title={`${label} ${t("cpChill")}`} items={chill}>
            {chill && chill.map((tr) => <TrackCard key={tr.id} track={tr} list={chill} />)}
          </Section>
        )}
      </div>
      {video && <AppleVideoPlayer video={video} onClose={() => setVideo(null)} />}
    </div>
  );
}
