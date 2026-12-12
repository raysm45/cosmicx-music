import React, { useMemo, useRef } from "react";
import { Heart, Play, Library as LibraryIcon, Youtube, Music2, ListMusic, ArrowLeft, ArrowRight, Check, ClipboardList, PlusCircle, ImagePlus, X, RotateCcw, Pencil, MoreHorizontal, Shuffle, Share2, Globe, Lock, Search, ListPlus, FolderSearch, Trash2, FolderOpen, Mic2, Disc, LayoutGrid, List } from "lucide-react";
import { usePlayer, useUI } from "../context.jsx";
import { useRouter, Link } from "../router.jsx";
import { TrackRow, ViewNotFound, ViewLoading, ConfirmDialog, CustomSelect, FlipList, CardAlbum, shuffleArray, thumbBlur, shareLink } from "../components.jsx";
import { SmartCover, StarLoader } from "../lib/brand.jsx";
import { useImmersiveHero, ImmersiveHero, useArtworkTint } from "../lib/immersive.jsx";
import { Api } from "../lib/api.js";

function normalizeLikedRows(rows) {
  return (Array.isArray(rows) ? rows : []).map((r) => ({
    id: r.video_id,
    videoId: r.video_id,
    title: r.title,
    artist: r.artist || (r.artist_name ? { name: r.artist_name } : null),
    artists: r.artists || null,
    album: r.album || null,
    cover: r.thumbnail,
    duration: r.duration,
    explicit: !!r.explicit,
  }));
}

function mergeTracks(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) {
    for (const tr of list || []) {
      if (!tr || seen.has(tr.id)) continue;
      seen.add(tr.id);
      out.push(tr);
    }
  }
  return out;
}

const LIB_VIEW_KEY = "cx_lib_view";

function useMq(query) {
  const [matches, setMatches] = React.useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    if (mq.addEventListener) mq.addEventListener("change", on); else mq.addListener(on);
    return () => { if (mq.removeEventListener) mq.removeEventListener("change", on); else mq.removeListener(on); };
  }, [query]);
  return matches;
}

function useGridCols(ref, fallback = 6) {
  const [cols, setCols] = React.useState(fallback);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      setCols((c) => (n > 0 && n !== c ? n : c));
    };
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cols;
}

function playlistItem(pl, t) {
  const cover = pl.cover_thumbnail ?? pl.songs?.[0]?.cover ?? null;
  const count = pl.songs ? pl.songs.length : (pl.song_count ?? 0);
  return { key: "pl" + pl.id, to: "playlist", params: { id: pl.id }, title: pl.name, sub: `${count} ${t("songsCount")}`, kind: t("playlistLabel"), cover, seed: "pl" + pl.id, round: false };
}

function albumItem(al, t) {
  const year = al.releaseDate ? String(al.releaseDate).slice(0, 4) : "";
  return { key: "al" + al.id, to: "album", params: { id: al.id }, title: al.title, sub: [al.artist?.name || al.artistLine, year].filter(Boolean).join(" \u00b7 "), kind: t("albumLabel"), cover: al.cover, seed: "album" + al.id + al.title, round: false };
}

function artistItem(a, t) {
  return { key: "ar" + a.id, to: "artist", params: { id: a.id }, title: a.name, sub: "", kind: t("artistLabel"), cover: a.image, seed: "artist" + a.id + a.name, round: true };
}

function useLibraryData() {
  const { playlists, liked, localTracks, playList, setPlaylistDetail, followedArtists, savedAlbums } = usePlayer();
  const { t, authUser, settings } = useUI();
  const en = settings?.language !== "id";
  const tt = (id, enStr) => (en ? enStr : id);
  const [tab, setTab] = React.useState("all");
  const [q, setQ] = React.useState("");
  const [likedTracks, setLikedTracks] = React.useState([]);
  const [songLimit, setSongLimit] = React.useState(60);
  const [collLimit, setCollLimit] = React.useState(40);
  const [view, setViewState] = React.useState(() => {
    try { return localStorage.getItem(LIB_VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; }
  });
  const requestedRef = useRef(new Set());
  const aliveRef = useRef(true);

  const setView = (v) => {
    setViewState(v);
    try { localStorage.setItem(LIB_VIEW_KEY, v); } catch {}
  };

  React.useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  React.useEffect(() => {
    if (!authUser) { setLikedTracks([]); return undefined; }
    let alive = true;
    Api.likes()
      .then((rows) => { if (alive) setLikedTracks(normalizeLikedRows(rows)); })
      .catch(() => {});
    return () => { alive = false; };
  }, [authUser, liked.size]);

  React.useEffect(() => {
    const pending = playlists.filter((pl) => !Array.isArray(pl.songs) && !requestedRef.current.has(String(pl.id)));
    if (!pending.length) return;
    pending.forEach((pl) => requestedRef.current.add(String(pl.id)));
    (async () => {
      for (let i = 0; i < pending.length; i += 4) {
        const chunk = pending.slice(i, i + 4);
        await Promise.all(chunk.map((pl) =>
          Api.playlist(pl.id)
            .then((detail) => { if (aliveRef.current) setPlaylistDetail(detail); })
            .catch(() => {})
        ));
        if (!aliveRef.current) return;
      }
    })();
  }, [playlists, setPlaylistDetail]);

  React.useEffect(() => { setSongLimit(60); setCollLimit(40); }, [q, tab]);

  const allSongs = useMemo(
    () => mergeTracks(likedTracks, localTracks, ...playlists.map((pl) => pl.songs)),
    [likedTracks, localTracks, playlists]
  );
  const artists = followedArtists;
  const albums = savedAlbums;

  const norm = q.trim().toLowerCase();
  const items = useMemo(() => {
    const has = (...parts) => !norm || parts.some((p) => p && String(p).toLowerCase().includes(norm));
    const albumName = (tr) => (typeof tr.album === "string" ? tr.album : (tr.album?.name || tr.album?.title || ""));
    return {
      pls: playlists.filter((pl) => has(pl.name)).map((pl) => playlistItem(pl, t)),
      als: albums.filter((al) => has(al.title, al.artist?.name, al.artistLine)).map((al) => albumItem(al, t)),
      ars: artists.filter((a) => has(a.name)).map((a) => artistItem(a, t)),
      songs: norm
        ? allSongs.filter((tr) => has(tr.title, tr.artist?.name, Array.isArray(tr.artists) ? tr.artists.map((a) => a?.name).join(" ") : "", albumName(tr)))
        : allSongs,
    };
  }, [norm, playlists, albums, artists, allSongs, t]);

  return {
    t, tt, en, tab, setTab, q, setQ, view, setView,
    liked, likedTracks, allSongs, items, playList,
    songLimit, setSongLimit, collLimit, setCollLimit,
    libSource: { type: "library", label: t("yourLibrary") },
    hasAnything: allSongs.length > 0 || playlists.length > 0 || albums.length > 0 || artists.length > 0,
    tabs: [
      { id: "all", label: tt("Semua", "All") },
      { id: "songs", label: tt("Lagu", "Songs") },
      { id: "artists", label: tt("Artis", "Artists") },
      { id: "albums", label: tt("Album", "Albums") },
      { id: "playlists", label: tt("Playlist", "Playlists") },
    ],
  };
}

function LibItem({ it, layout }) {
  const size = layout === "row" ? 56 : 200;
  const sub = layout === "row" ? [it.kind, it.sub].filter(Boolean).join(" \u00b7 ") : (it.sub || it.kind);
  return (
    <Link to={it.to} params={it.params} className={`lib2-item is-${layout} ${it.round ? "is-round" : ""}`}>
      <span className="lib2-art">
        <SmartCover src={it.cover} seed={it.seed} size={size} radius={it.round ? 999 : 8} style={{ width: "100%", height: "100%" }} />
      </span>
      <span className="lib2-meta">
        <span className="lib2-title">{it.title}</span>
        <span className="lib2-sub">{sub}</span>
      </span>
    </Link>
  );
}

function LibPin({ Icon, accent = false, title, sub, to, onOpen, onPlay, playLabel }) {
  const body = (
    <>
      <span className={`lib2-pin-ic ${accent ? "is-accent" : ""}`}><Icon size={20} fill={accent ? "currentColor" : "none"} /></span>
      <span className="lib2-meta">
        <span className="lib2-title">{title}</span>
        <span className="lib2-sub">{sub}</span>
      </span>
    </>
  );
  return (
    <div className="lib2-pin">
      {to
        ? <Link to={to} className="lib2-pin-main">{body}</Link>
        : <button type="button" className="lib2-pin-main" onClick={onOpen}>{body}</button>}
      {onPlay && (
        <button type="button" className="lib2-pin-play" onClick={onPlay} aria-label={playLabel}>
          <Play size={16} fill="currentColor" />
        </button>
      )}
    </div>
  );
}

function LibShelf({ title, items, onMore, moreLabel }) {
  const ref = useRef(null);
  const cols = useGridCols(ref);
  return (
    <section className="lib2-section">
      <div className="lib2-section-head">
        <h2>{title}</h2>
        {items.length > cols && <button type="button" className="lib2-link" onClick={onMore}>{moreLabel}</button>}
      </div>
      <div ref={ref} className="lib2-grid is-shelf">
        {items.slice(0, cols).map((it) => <LibItem key={it.key} it={it} layout="grid" />)}
      </div>
    </section>
  );
}

function LibEmpty({ Icon, title, sub }) {
  return (
    <div className="cosmicx-empty">
      <Icon size={34} color="var(--ink-faint)" />
      <div className="title">{title}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

function LibBody({ lib, isMobile }) {
  const { t, tt, tab, setTab, q, view, items, allSongs, likedTracks, liked, playList, libSource, songLimit, setSongLimit, collLimit, setCollLimit, hasAnything } = lib;
  const { pls, als, ars, songs } = items;
  const searching = q.trim() !== "";
  const rowMode = isMobile || view === "list";
  const noResult = <LibEmpty Icon={Search} title={tt("Tidak ada hasil", "No results")} sub={tt(`Tidak ada yang cocok dengan \u201c${q.trim()}\u201d.`, `Nothing matched \u201c${q.trim()}\u201d.`)} />;

  const likedPin = (
    <LibPin
      Icon={Heart} accent title={t("navLikedSongs")} sub={`${liked.size} ${t("songsCount")}`} to="liked"
      onPlay={likedTracks.length ? () => playList(likedTracks, 0, { type: "library", label: t("navLikedSongs") }) : null}
      playLabel={t("playAll")}
    />
  );
  const songsPin = (
    <LibPin Icon={Music2} title={tt("Semua lagu", "All songs")} sub={`${allSongs.length} ${t("songsCount")}`} onOpen={() => setTab("songs")} />
  );

  if (tab === "all") {
    const mixed = [...pls, ...als, ...ars];
    const hasCollections = mixed.length > 0;
    const previewSongs = searching ? songs.slice(0, 8) : [];
    if (searching && !hasCollections && !previewSongs.length) return noResult;
    const seeAllLabel = tt("Lihat semua", "See all");
    return (
      <>
        {!searching && <div className="lib2-pins">{likedPin}{songsPin}</div>}

        {isMobile ? (
          hasCollections && (
            <>
              <div className="lib2-list">
                {mixed.slice(0, collLimit).map((it) => <LibItem key={it.key} it={it} layout="row" />)}
              </div>
              {mixed.length > collLimit && (
                <div className="lib2-more"><button type="button" className="cosmicx-btn-ghost" onClick={() => setCollLimit((n) => n + 40)}>{tt("Tampilkan lebih banyak", "Show more")}</button></div>
              )}
            </>
          )
        ) : (
          <>
            {pls.length > 0 && <LibShelf title={tt("Playlist", "Playlists")} items={pls} onMore={() => setTab("playlists")} moreLabel={seeAllLabel} />}
            {als.length > 0 && <LibShelf title={tt("Album", "Albums")} items={als} onMore={() => setTab("albums")} moreLabel={seeAllLabel} />}
            {ars.length > 0 && <LibShelf title={tt("Artis", "Artists")} items={ars} onMore={() => setTab("artists")} moreLabel={seeAllLabel} />}
          </>
        )}

        {previewSongs.length > 0 && (
          <section className="lib2-section">
            <div className="lib2-section-head">
              <h2>{tt("Lagu", "Songs")}</h2>
              {songs.length > previewSongs.length && <button type="button" className="lib2-link" onClick={() => setTab("songs")}>{seeAllLabel}</button>}
            </div>
            <div>
              {previewSongs.map((tr, i) => (
                <TrackRow key={tr.id} track={tr} index={i} list={songs} showIndex={false} showAlbum={!isMobile} queueMode="context" source={libSource} />
              ))}
            </div>
          </section>
        )}

        {!searching && !hasAnything && <LibEmpty Icon={LibraryIcon} title={tt("Koleksimu masih kosong", "Your library is empty")} sub={t("noPlaylistsYetLong")} />}
      </>
    );
  }

  if (tab === "songs") {
    if (!songs.length) {
      return searching
        ? noResult
        : <LibEmpty Icon={Music2} title={tt("Belum ada lagu", "No songs yet")} sub={tt("Suka lagu atau tambahkan ke playlist, nanti muncul di sini.", "Like songs or add them to a playlist and they\u2019ll show up here.")} />;
    }
    return (
      <>
        <div className="lib2-songbar">
          <span className="count">{songs.length} {t("songsCount")}</span>
          <button type="button" className="lib2-btn is-ghost" onClick={() => playList(shuffleArray(songs), 0, libSource)}>
            <Shuffle size={15} /> {t("shuffle")}
          </button>
          <button type="button" className="lib2-btn is-primary" onClick={() => playList(songs, 0, libSource)}>
            <Play size={15} fill="currentColor" /> {t("playAll")}
          </button>
        </div>
        <div>
          {songs.slice(0, songLimit).map((tr, i) => (
            <TrackRow key={tr.id} track={tr} index={i} list={songs} showAlbum={!isMobile} showIndex={!isMobile} queueMode="context" source={libSource} />
          ))}
        </div>
        {songs.length > songLimit && (
          <div className="lib2-more"><button type="button" className="cosmicx-btn-ghost" onClick={() => setSongLimit((n) => n + 60)}>{tt("Tampilkan lebih banyak", "Show more")}</button></div>
        )}
      </>
    );
  }

  const list = tab === "artists" ? ars : tab === "albums" ? als : pls;
  const empty = {
    artists: { Icon: Mic2, title: tt("Belum ada artist yang diikuti", "No followed artists yet"), sub: tt("Ikuti artist dari halaman artist, nanti muncul di sini.", "Follow artists from their page and they\u2019ll appear here.") },
    albums: { Icon: Disc, title: tt("Belum ada album yang disimpan", "No saved albums yet"), sub: tt("Tekan ikon hati di halaman album untuk menyimpannya ke sini.", "Tap the heart icon on an album page to save it here.") },
    playlists: { Icon: ListMusic, title: tt("Belum ada playlist", "No playlists yet"), sub: t("noPlaylistsYetLong") },
  }[tab];

  return (
    <>
      {tab === "playlists" && !searching && <div className="lib2-pins is-single">{likedPin}</div>}
      {list.length === 0
        ? (searching ? noResult : <LibEmpty {...empty} />)
        : rowMode
          ? <div className="lib2-list">{list.map((it) => <LibItem key={it.key} it={it} layout="row" />)}</div>
          : <div className="lib2-grid">{list.map((it) => <LibItem key={it.key} it={it} layout="grid" />)}</div>}
    </>
  );
}

function LibraryDesktop({ lib }) {
  const { t, tt, tab, setTab, tabs, q, setQ, view, setView } = lib;
  const showViewToggle = tab === "artists" || tab === "albums" || tab === "playlists";
  const searchPh = tt("Cari di koleksi", "Search in library");
  return (
    <div className="cosmicx-view-enter lib2 is-desktop">
      <header className="lib2-head">
        <h1>{t("yourLibrary")}</h1>
        <div className="lib2-actions">
          <Link to="libraryLocal" className="lib2-action"><FolderSearch size={16} /> {tt("Lokal", "Local")}</Link>
          <Link to="libraryImport" className="lib2-action"><Youtube size={16} /> {tt("Import dari YouTube", "Import from YouTube")}</Link>
        </div>
      </header>

      <div className="lib2-toolbar">
        <div className="lib2-tabs" role="tablist">
          {tabs.map((tb) => (
            <button key={tb.id} type="button" role="tab" aria-selected={tab === tb.id} className={`lib2-tab ${tab === tb.id ? "active" : ""}`} onClick={() => setTab(tb.id)}>
              {tb.label}
            </button>
          ))}
        </div>
        <div className="lib2-tools">
          <label className="lib2-search">
            <Search size={15} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPh} aria-label={searchPh} />
            {q && <button type="button" onClick={() => setQ("")} aria-label={tt("Hapus pencarian", "Clear search")}><X size={14} /></button>}
          </label>
          {showViewToggle && (
            <div className="lib2-seg" role="group" aria-label={tt("Tampilan", "View")}>
              <button type="button" className={view === "grid" ? "active" : ""} onClick={() => setView("grid")} aria-label={tt("Tampilan grid", "Grid view")} aria-pressed={view === "grid"}><LayoutGrid size={15} /></button>
              <button type="button" className={view === "list" ? "active" : ""} onClick={() => setView("list")} aria-label={tt("Tampilan daftar", "List view")} aria-pressed={view === "list"}><List size={16} /></button>
            </div>
          )}
        </div>
      </div>

      <LibBody lib={lib} isMobile={false} />
    </div>
  );
}

function LibraryMobile({ lib }) {
  const { t, tt, tab, setTab, tabs, q, setQ } = lib;
  const [searchOpen, setSearchOpen] = React.useState(q !== "");
  const closeSearch = () => { setQ(""); setSearchOpen(false); };
  const searchPh = tt("Cari di koleksi", "Search in library");
  return (
    <div className="cosmicx-view-enter lib2 is-mobile">
      <header className="lib2-head">
        <h1>{t("yourLibrary")}</h1>
        <div className="lib2-actions">
          <button type="button" className="lib2-iconbtn" onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))} aria-label={searchPh}><Search size={20} /></button>
          <Link to="libraryLocal" className="lib2-iconbtn" aria-label={tt("Musik lokal", "Local music")}><FolderSearch size={20} /></Link>
          <Link to="libraryImport" className="lib2-iconbtn" aria-label={tt("Import dari YouTube", "Import from YouTube")}><Youtube size={20} /></Link>
        </div>
      </header>

      {searchOpen && (
        <label className="lib2-search is-block">
          <Search size={15} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPh} aria-label={searchPh} />
          <button type="button" onClick={closeSearch} aria-label={tt("Tutup pencarian", "Close search")}><X size={16} /></button>
        </label>
      )}

      <div className="lib2-chips" role="tablist">
        {tabs.map((tb) => (
          <button key={tb.id} type="button" role="tab" aria-selected={tab === tb.id} className={`lib2-chip ${tab === tb.id ? "active" : ""}`} onClick={() => setTab(tb.id)}>
            {tb.label}
          </button>
        ))}
      </div>

      <LibBody lib={lib} isMobile />
    </div>
  );
}

export function LibraryPage() {
  const isMobile = useMq("(max-width: 860px)");
  const lib = useLibraryData();
  return isMobile ? <LibraryMobile lib={lib} /> : <LibraryDesktop lib={lib} />;
}

export function LikedPage() {
  const { liked, toggleLike, playList } = usePlayer();
  const { t } = useUI();
  const [likedTracks, setLikedTracks] = React.useState(null);

  const fetchLiked = () => {
    import("../lib/api.js").then(({ Api }) =>
      Api.likes()
        .then((rows) => setLikedTracks(normalizeLikedRows(rows)))
        .catch(() => setLikedTracks([]))
    );
  };

  React.useEffect(() => { fetchLiked(); }, []);

  const handleUnlike = async (track) => {
    setLikedTracks((prev) => prev.filter((tr) => tr.id !== track.id));
    await toggleLike(track);
  };

  return (
    <div className="cosmicx-view-enter">
      <div className="cosmicx-hero">
        <div className="art"><div style={{ width: 176, height: 176, borderRadius: "var(--radius-lg)", background: "linear-gradient(150deg, var(--berry), var(--bg-elev-3))", display: "flex", alignItems: "center", justifyContent: "center" }}><Heart size={54} color="var(--accent-ink)" fill="var(--accent-ink)" /></div></div>
        <div className="cosmicx-hero-meta"><div className="eyebrow">{t("playlistLabel")}</div><h1 className="font-display">{t("navLikedSongs")}</h1><div className="stats"><span>{liked.size} {t("songsCount")}</span></div></div>
      </div>
      {likedTracks === null ? null : likedTracks.length > 0 ? (
        <>
          <div className="cosmicx-hero-actions"><button className="cosmicx-play-btn is-hero" style={{ width: 52, height: 52 }} onClick={() => playList(likedTracks, 0, { type: "library", label: t("navLikedSongs") })} aria-label={t("playAll")}><Play size={22} fill="currentColor" /></button></div>
          <div>{likedTracks.map((tr, i) => <TrackRow key={tr.id} track={tr} index={i} list={likedTracks} showAlbum onRemove={() => handleUnlike(tr)} removeLabel={t("menuRemoveLiked")} queueMode="context" source={{ type: "library", label: t("navLikedSongs") }} />)}</div>
        </>
      ) : (
        <div className="cosmicx-empty"><Heart size={38} color="var(--ink-faint)" /><div className="title">{t("noLikedYet")}</div><div className="sub">{t("noLikedYetSub")}</div></div>
      )}
    </div>
  );
}

function PlaylistCoverModal({ pl, onClose }) {
  const { setPlaylistCover } = usePlayer();
  const { t } = useUI();

  const options = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const s of pl.songs || []) {
      if (!s.cover || seen.has(s.cover)) continue;
      seen.add(s.cover);
      out.push(s);
    }
    return out;
  }, [pl.songs]);

  const currentCover = pl.cover_thumbnail ?? null;

  const handlePick = (song) => {
    setPlaylistCover(pl.id, song.cover, song.videoId || song.id);
    onClose();
  };

  const handleReset = () => {
    setPlaylistCover(pl.id, null, null);
    onClose();
  };

  return (
    <div className="cosmicx-modal-backdrop" onClick={onClose}>
      <div className="cosmicx-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cosmicx-modal-head">
          <div className="cosmicx-modal-title">{t("changeCoverTitle")}</div>
          <button className="cosmicx-icon-btn sm" onClick={onClose} aria-label={t("close")}><X size={17} /></button>
        </div>
        <p className="cosmicx-bio" style={{ padding: 0, marginBottom: 14, fontSize: 13 }}>{t("changeCoverSub")}</p>
        {options.length > 0 ? (
          <div className="cosmicx-cover-pick-grid">
            {options.map((s) => (
              <button
                key={s.id}
                className={`cosmicx-cover-pick-item ${currentCover === s.cover ? "active" : ""}`}
                onClick={() => handlePick(s)}
                title={s.title}
              >
                <SmartCover src={s.cover} seed={"cov" + s.id} size={110} radius={8} style={{ width: "100%", aspectRatio: "1 / 1" }} />
                {currentCover === s.cover && <span className="check"><Check size={14} /></span>}
              </button>
            ))}
          </div>
        ) : (
          <div className="eyebrow" style={{ padding: "8px 2px" }}>{t("changeCoverEmpty")}</div>
        )}
        {currentCover && (
          <button className="cosmicx-btn-ghost" style={{ width: "100%", marginTop: 14 }} onClick={handleReset}>
            <RotateCcw size={14} /> {t("useDefaultCover")}
          </button>
        )}
      </div>
    </div>
  );
}

function PlaylistEditModal({ pl, onClose }) {
  const { updatePlaylistMeta } = usePlayer();
  const { t } = useUI();
  const [name, setName] = React.useState(pl.name || "");
  const [description, setDescription] = React.useState(pl.description || "");
  const [isPublic, setIsPublic] = React.useState(!!pl.is_public);
  const [saving, setSaving] = React.useState(false);
  const nameRef = React.useRef(null);

  React.useEffect(() => { nameRef.current?.focus(); }, []);

  const handleSave = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const ok = await updatePlaylistMeta(pl.id, { name: trimmed, description: description.trim(), isPublic });
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <div className="cosmicx-modal-backdrop" onClick={onClose}>
      <div className="cosmicx-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cosmicx-modal-head">
          <div className="cosmicx-modal-title">{t("editPlaylistTitle")}</div>
          <button className="cosmicx-icon-btn sm" onClick={onClose} aria-label={t("close")}><X size={17} /></button>
        </div>
        <div className="cosmicx-field">
          <label className="cosmicx-field-label" htmlFor="pl-edit-name">{t("playlistNameLabel")}</label>
          <input
            id="pl-edit-name"
            ref={nameRef}
            className="cosmicx-input"
            placeholder={t("playlistNamePlaceholder")}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleSave(); if (e.key === "Escape") onClose(); }}
          />
        </div>
        <div className="cosmicx-field">
          <label className="cosmicx-field-label" htmlFor="pl-edit-desc">{t("playlistDescLabel")}</label>
          <textarea
            id="pl-edit-desc"
            className="cosmicx-textarea"
            placeholder={t("playlistDescPlaceholder")}
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <label className="cosmicx-settings-row" style={{ padding: "10px 0", borderBottom: "none" }}>
          <div><div className="label">{t("makePublicLabel")}</div><div className="hint">{t("makePublicHint")}</div></div>
          <span
            className={`cosmicx-switch ${isPublic ? "on" : ""}`}
            onClick={() => setIsPublic((v) => !v)}
            role="switch"
            aria-checked={isPublic}
            tabIndex={0}
            onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); setIsPublic((v) => !v); } }}
          >
            <span className="knob" />
          </span>
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button className="cosmicx-btn-primary" style={{ flex: 1 }} disabled={!name.trim() || saving} onClick={handleSave}>
            {saving ? <StarLoader size={20} color="currentColor" /> : t("save")}
          </button>
          <button className="cosmicx-btn-ghost" onClick={onClose}>{t("cancel")}</button>
        </div>
      </div>
    </div>
  );
}

export function PlaylistPage() {
  const { params } = useRouter();
  const { playlists, playList, removeFromPlaylist, deletePlaylist, setPlaylistDetail, addAllToQueueEnd, playAllNext } = usePlayer();
  const { navigate } = useRouter();
  const { openContextMenu, openAddToPlaylist, pushToast, authUser, t } = useUI();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = React.useState(false);
  const [editOpen, setEditOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const searchRef = React.useRef(null);
  const isRemote = !!params.id && !/^\d+$/.test(String(params.id));
  const [remote, setRemote] = React.useState({ id: null, data: null, status: "idle" });
  React.useEffect(() => {
    if (!isRemote) return undefined;
    let alive = true;
    setRemote({ id: params.id, data: null, status: "loading" });
    Api.ytPlaylist(params.id)
      .then((data) => { if (alive) setRemote({ id: params.id, data, status: "ok" }); })
      .catch(() => { if (alive) setRemote({ id: params.id, data: null, status: "error" }); });
    return () => { alive = false; };
  }, [params.id, isRemote]);
  const remoteReady = isRemote && remote.id === params.id;
  const remoteLoading = isRemote && (!remoteReady || remote.status === "loading");
  const pl = isRemote
    ? (remoteReady ? remote.data : null)
    : playlists.find((p) => String(p.id) === String(params.id));
  const [displaySongs, setDisplaySongs] = React.useState(pl?.songs || []);
  const [localShuffle, setLocalShuffle] = React.useState(false);

  React.useEffect(() => {
    setDisplaySongs(localShuffle ? shuffleArray(pl?.songs || []) : (pl?.songs || []));
  }, [pl?.songs, localShuffle]);

  React.useEffect(() => {
    if (!params.id || isRemote) return;
    import("../lib/api.js").then(({ Api }) =>
      Api.playlist(params.id)
        .then((detail) => setPlaylistDetail(detail))
        .catch(() => {})
    );
  }, [params.id]);

  React.useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);
  React.useEffect(() => { setSearchOpen(false); setQuery(""); }, [params.id]);

  const isOwner = !!authUser && String(authUser.id) === String(pl?.user_id);
  const cover = pl?.cover_thumbnail ?? pl?.songs?.[0]?.cover ?? null;
  const tint = useArtworkTint(cover);
  const { mediaRef, pageRef, heroRef } = useImmersiveHero({ ready: !!pl, tint });

  if (!pl) {
    if (remoteLoading) return <div className="cosmicx-am-fallback"><ViewLoading /></div>;
    return <div className="cosmicx-am-fallback"><ViewNotFound label={t("playlistLabel")} /></div>;
  }
  const q = query.trim().toLowerCase();
  const visibleSongs = q
    ? (displaySongs || []).filter((s) => s.title?.toLowerCase().includes(q) || s.artist?.name?.toLowerCase().includes(q))
    : displaySongs;

  return (
    <div ref={pageRef} className="cosmicx-view-enter cosmicx-am-page is-cover-page cosmicx-playlist-page">
      <ImmersiveHero
        mediaRef={mediaRef}
        heroRef={heroRef}
        coverStyle
        media={<SmartCover src={cover} seed={"banner-pl" + pl.id} size={1400} radius={0} style={{ width: "100%", height: "100%" }} />}
      >
        <div className="cosmicx-am-kicker">
          {t("playlistLabel")}
          {pl.is_public !== undefined && (
            <span className="cosmicx-playlist-visibility">
              {pl.is_public ? <Globe size={12} /> : <Lock size={12} />} {pl.is_public ? t("publicLabel") : t("privateLabel")}
            </span>
          )}
        </div>
        <h1 className="cosmicx-am-name">{pl.name}</h1>
        <div className="cosmicx-am-sub"><span>{pl.songs?.length || 0} {t("songsCount")}</span></div>
        <div className="cosmicx-am-actions">
          {isOwner && (
            <button className="cosmicx-am-ghost" onClick={() => setEditOpen(true)} aria-label={t("editPlaylistBtn")} title={t("editPlaylistBtn")}>
              <Pencil size={17} />
            </button>
          )}
          {pl.songs?.length > 0 && (
            <button className={`cosmicx-am-ghost ${localShuffle ? "active" : ""}`} onClick={() => setLocalShuffle((v) => !v)} aria-label={t("shuffle")} aria-pressed={localShuffle} title={t("shuffle")}>
              <Shuffle size={18} />
            </button>
          )}
          {pl.songs?.length > 0 && <button className="cosmicx-am-cta" onClick={() => playList(pl.songs, 0, { type: "library", label: pl.name }, localShuffle)} aria-label={t("playAll")} title={t("playAll")}><Play size={25} fill="currentColor" /></button>}
        <button
          className="cosmicx-am-ghost"
          aria-label={t("playlistMenuLabel")}
          title={t("playlistMenuLabel")}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const hasSongs = pl.songs?.length > 0;
            const items = [
              ...(hasSongs ? [{ label: t("findInPlaylistBtn"), icon: <Search size={20} />, onSelect: () => setSearchOpen(true) }] : []),
              ...(hasSongs ? [{ label: t("playAfterThisBtn"), icon: <ListMusic size={20} />, onSelect: () => playAllNext(pl.songs) }] : []),
              ...(hasSongs ? [{ label: t("addToQueueBtn"), icon: <ListPlus size={20} />, onSelect: () => addAllToQueueEnd(pl.songs) }] : []),
              ...(hasSongs ? [{ label: t("saveToPlaylistBtn"), icon: <LibraryIcon size={20} />, onSelect: () => openAddToPlaylist(pl.songs) }] : []),
              ...(isOwner ? [{ label: t("changeCoverBtn"), icon: <ImagePlus size={20} />, onSelect: () => setCoverPickerOpen(true) }] : []),
              { label: t("sharePlaylistBtn"), icon: <Share2 size={20} />, onSelect: () => { shareLink({ title: pl.name, text: pl.name, url: window.location.href }).then((res) => { if (res === "copied") pushToast(t("playlistLinkCopied")); }); } },
              ...(isOwner ? [{ label: t("deletePlaylistBtn"), icon: <X size={20} />, danger: true, onSelect: () => setConfirmDelete(true) }] : []),
            ];
            items.sheet = {
              cover, seed: "pl" + pl.id, title: pl.name,
              subtitle: `${pl.songs?.length || 0} ${t("songsCount")}`,
            };
            openContextMenu(r.left, r.bottom + 6, items);
          }}
        >
          <MoreHorizontal size={18} />
        </button>
        </div>
      </ImmersiveHero>

      <div className="cosmicx-am-body is-tracklist">
        <div className="cosmicx-am-body-inner">
      {searchOpen && (
        <div className="cosmicx-field" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search size={15} color="var(--ink-faint)" style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)" }} />
            <input
              ref={searchRef}
              className="cosmicx-input"
              style={{ paddingLeft: 38, marginBottom: 0 }}
              placeholder={t("findInPlaylistPlaceholder")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { setSearchOpen(false); setQuery(""); } }}
            />
          </div>
          <button className="cosmicx-icon-btn sm" onClick={() => { setSearchOpen(false); setQuery(""); }} aria-label={t("close")}><X size={17} /></button>
        </div>
      )}
          {pl.songs?.length > 0 ? (
            visibleSongs.length > 0 ? (
              <FlipList
                items={visibleSongs}
                getKey={(tr) => tr.id}
                renderItem={(tr) => (
                  <TrackRow track={tr} index={pl.songs.indexOf(tr)} list={pl.songs} showAlbum onRemove={isOwner ? () => removeFromPlaylist(pl.id, tr.id) : undefined} removeLabel={t("removeFromThisPlaylist")} queueMode="context" source={{ type: "library", label: pl.name }} shuffleOverride={localShuffle} />
                )}
              />
            ) : (
              <div className="cosmicx-empty"><div className="title">{t("findInPlaylistNoResults")}</div></div>
            )
          ) : (
            <div className="cosmicx-empty"><div className="title">{t("playlistEmpty")}</div><div className="sub">{t("playlistEmptySub")}</div></div>
          )}
        </div>
      </div>
      {isOwner && coverPickerOpen && <PlaylistCoverModal pl={pl} onClose={() => setCoverPickerOpen(false)} />}
      {isOwner && editOpen && <PlaylistEditModal pl={pl} onClose={() => setEditOpen(false)} />}
      <ConfirmDialog
        open={confirmDelete}
        title={`${t("deletePlaylistConfirmTitle")} "${pl.name}"?`}
        message={t("deletePlaylistConfirmMsg")}
        confirmLabel={t("yesDelete")}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); deletePlaylist(pl.id); navigate("library"); }}
      />
    </div>
  );
}

export function LibraryLocalPage() {
  const { localTracks, localScan, scanLocalFiles, clearLocalLibrary, playList } = usePlayer();
  const { t, settings } = useUI();
  const en = settings?.language !== "id";
  const tt = (id, enStr) => (en ? enStr : id);
  const fileInputRef = useRef(null);
  const localLabel = tt("Lagu Lokal", "Local Songs");

  const handlePick = () => fileInputRef.current?.click();
  const handleChange = (e) => {
    const files = e.target.files;
    if (files && files.length) scanLocalFiles(files);
    e.target.value = "";
  };
  const totalDurationLabel = useMemo(() => {
    const secs = localTracks.reduce((sum, tr) => sum + (tr.duration || 0), 0);
    const mins = Math.round(secs / 60);
    return en ? `${mins} min` : `${mins} menit`;
  }, [localTracks, en]);

  return (
    <div className="cosmicx-view-enter">
      <Link to="library" className="cosmicx-import-back"><ArrowLeft size={14} /> {tt("Balik ke Koleksi", "Back to Library")}</Link>
      <div className="cosmicx-greet" style={{ paddingBottom: 10, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 className="font-display" style={{ fontSize: "clamp(20px,3vw,26px)" }}>{localLabel}</h1>
          <div className="sub" style={{ color: "var(--ink-faint)", fontSize: 13 }}>
            {localTracks.length > 0
              ? tt(`${localTracks.length} lagu \u00b7 ${totalDurationLabel} \u00b7 dari perangkat ini`, `${localTracks.length} songs \u00b7 ${totalDurationLabel} \u00b7 from this device`)
              : tt("Pindai folder musik di perangkatmu (file di atas 1 menit dianggap lagu)", "Scan a music folder on your device (files over 1 minute count as songs)")}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {localTracks.length > 0 && (
            <button className="cosmicx-btn-ghost" onClick={clearLocalLibrary} disabled={localScan.scanning}>
              <Trash2 size={15} /> {tt("Hapus", "Clear")}
            </button>
          )}
          <button className="cosmicx-btn-primary" onClick={handlePick} disabled={localScan.scanning}>
            {localScan.scanning ? <><StarLoader size={20} color="currentColor" /> {tt("Memindai...", "Scanning...")}</> : <><FolderSearch size={15} /> {localTracks.length ? tt("Pindai ulang", "Rescan") : tt("Pindai folder musik", "Scan music folder")}</>}
          </button>
        </div>
      </div>

      <input
        ref={(el) => {
          fileInputRef.current = el;
          if (el) { el.setAttribute("webkitdirectory", ""); el.setAttribute("directory", ""); }
        }}
        type="file"
        accept="audio/*"
        multiple
        style={{ display: "none" }}
        onChange={handleChange}
      />

      {localScan.scanning && (
        <div className="cosmicx-import-tutorial" style={{ marginBottom: 16 }}>
          <div className="head"><StarLoader size={20} /> {tt(`Memindai ${localScan.checked} / ${localScan.total} file...`, `Scanning ${localScan.checked} / ${localScan.total} files...`)}</div>
          <div className="sub" style={{ fontSize: 13, marginTop: 4 }}>{tt(`${localScan.found} lagu ditemukan sejauh ini (file di bawah 1 menit dilewati).`, `${localScan.found} songs found so far (files under 1 minute are skipped).`)}</div>
        </div>
      )}

      {!localScan.scanning && localTracks.length === 0 && (
        <div className="cosmicx-empty">
          <FolderOpen size={32} color="var(--ink-faint)" style={{ marginBottom: 8 }} />
          <div className="title">{tt("Belum ada lagu lokal", "No local songs yet")}</div>
          <div className="sub">{tt('Ketuk "Pindai folder musik", lalu pilih folder tempat lagu-lagumu disimpan. Cosmicx akan otomatis melewati file di bawah 1 menit.', 'Tap "Scan music folder", then choose the folder where your songs are stored. Cosmicx will automatically skip files under 1 minute.')}</div>
        </div>
      )}

      {localTracks.length > 0 && (
        <>
          <div className="cosmicx-import-actions" style={{ marginBottom: 8 }}>
            <button className="cosmicx-btn-ghost" onClick={() => playList(localTracks, 0, { type: "local", label: localLabel })}>
              <Play size={15} /> {t("playAll")}
            </button>
          </div>
          <div>
            {localTracks.map((tr, i) => (
              <TrackRow key={tr.id} track={tr} index={i} list={localTracks} queueMode="context" source={{ type: "local", label: localLabel }} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ImportStepper({ step, en }) {
  const steps = [
    { n: 1, label: en ? "Source" : "Sumber" },
    { n: 2, label: en ? "Configure" : "Konfigurasi" },
    { n: 3, label: "Import" },
  ];
  return (
    <div className="cosmicx-import-steps">
      {steps.map((s, i) => (
        <React.Fragment key={s.n}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div className={`cosmicx-import-step-dot ${step === s.n ? "active" : step > s.n ? "done" : ""}`}>
              {step > s.n ? <Check size={14} /> : s.n}
            </div>
            <span className={`cosmicx-import-step-label ${step === s.n ? "active" : ""}`}>{s.label}</span>
          </div>
          {i < steps.length - 1 && <div className={`cosmicx-import-step-line ${step > s.n ? "done" : ""}`} />}
        </React.Fragment>
      ))}
    </div>
  );
}

export function ImportPage() {
  const { playlists, refreshPlaylists } = usePlayer();
  const { settings } = useUI();
  const en = settings?.language !== "id";
  const tt = (id, enStr) => (en ? enStr : id);
  const formatSongCount = (n) => (en ? `${n} ${n === 1 ? "song" : "songs"}` : `${n} lagu`);
  const { navigate } = useRouter();

  const [step, setStep] = React.useState(1);
  const [sourceTab, setSourceTab] = React.useState("youtube");
  const [url, setUrl] = React.useState("");
  const [resolving, setResolving] = React.useState(false);
  const [resolveError, setResolveError] = React.useState(null);
  const [resolved, setResolved] = React.useState(null);

  const [targetMode, setTargetMode] = React.useState(playlists.length > 0 ? "existing" : "new");
  const [selectedPlaylistId, setSelectedPlaylistId] = React.useState(playlists[0]?.id || "");
  const [newName, setNewName] = React.useState("");

  const [committing, setCommitting] = React.useState(false);
  const [commitError, setCommitError] = React.useState(null);
  const [progress, setProgress] = React.useState(0);
  const [result, setResult] = React.useState(null);
  const progressTimer = React.useRef(null);

  const switchSource = (tab) => {
    if (tab === sourceTab) return;
    setSourceTab(tab);
    setUrl("");
    setResolveError(null);
  };

  const handleResolve = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;
    setResolving(true);
    setResolveError(null);
    try {
      const data = sourceTab === "spotify"
        ? await Api.resolveSpotifyImport(trimmed)
        : await Api.resolveYoutubeImport(trimmed);
      setResolved(data);
      setNewName(data.title || tt("Playlist Impor", "Imported Playlist"));
      setStep(2);
    } catch (err) {
      setResolveError(err.message || tt("Gagal ambil data playlist, coba cek link-nya lagi.", "Couldn\u2019t fetch playlist data. Check the link and try again."));
    } finally {
      setResolving(false);
    }
  };

  const startFakeProgress = () => {
    setProgress(8);
    progressTimer.current = setInterval(() => {
      setProgress((p) => (p < 88 ? p + Math.max(1, (88 - p) / 12) : p));
    }, 220);
  };
  const stopFakeProgress = () => {
    if (progressTimer.current) clearInterval(progressTimer.current);
    progressTimer.current = null;
  };
  React.useEffect(() => () => stopFakeProgress(), []);

  const handleCommit = async () => {
    if (targetMode === "existing" && !selectedPlaylistId) return;
    setStep(3);
    setCommitting(true);
    setCommitError(null);
    startFakeProgress();
    try {
      const body = { songs: resolved.songs, sourceTitle: resolved.title, source: sourceTab };
      if (targetMode === "existing") body.playlistId = selectedPlaylistId;
      else body.newPlaylistName = (newName || resolved.title || tt("Playlist Impor", "Imported Playlist")).trim();

      const res = await Api.commitYoutubeImport(body);
      stopFakeProgress();
      setProgress(100);
      setResult(res);
      refreshPlaylists();
    } catch (err) {
      stopFakeProgress();
      setCommitError(err.message || tt("Import gagal, coba lagi ya.", "Import failed. Please try again."));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="cosmicx-view-enter cosmicx-import-page">
      <Link to="library" className="cosmicx-import-back"><ArrowLeft size={14} /> {tt("Balik ke Koleksi", "Back to Library")}</Link>
      <div className="cosmicx-greet" style={{ paddingBottom: 4 }}>
        <h1 className="font-display" style={{ fontSize: "clamp(20px,3vw,26px)" }}>Import Playlist</h1>
      </div>
      <ImportStepper step={step} en={en} />

      {step === 1 && (
        <div>
          <div className="cosmicx-import-tabs">
            <button className={`cosmicx-import-tab ${sourceTab === "youtube" ? "active" : ""}`} onClick={() => switchSource("youtube")}>
              <Youtube size={20} color="var(--berry-strong)" />
              <span className="name">YouTube</span>
            </button>
            <button className={`cosmicx-import-tab ${sourceTab === "spotify" ? "active" : ""}`} onClick={() => switchSource("spotify")}>
              <Music2 size={20} color="var(--accent-strong)" />
              <span className="name">Spotify</span>
            </button>
          </div>

          <input
            className="cosmicx-input"
            placeholder={sourceTab === "spotify" ? tt("Tempel link playlist Spotify di sini...", "Paste a Spotify playlist link here...") : tt("Tempel link playlist YouTube di sini...", "Paste a YouTube playlist link here...")}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && url.trim() && !resolving) handleResolve(); }}
          />
          {resolveError && <div className="cosmicx-import-error">{resolveError}</div>}

          {sourceTab === "youtube" ? (
            <div className="cosmicx-import-tutorial">
              <div className="head"><ClipboardList size={15} color="var(--accent-strong)" /> {tt("Cara salin link playlist YouTube", "How to copy a YouTube playlist link")}</div>
              <ol>
                <li>{tt("Buka aplikasi atau situs YouTube, lalu buka playlist yang mau diimpor.", "Open the YouTube app or website and open the playlist you want to import.")}</li>
                <li>{tt('Ketuk tombol "Bagikan" (ikon panah / titik tiga di atas playlist).', 'Tap the "Share" button (arrow / three-dots icon above the playlist).')}</li>
                <li>{tt('Pilih "Salin link", lalu tempel link-nya di kotak di atas.', 'Select "Copy link", then paste it into the box above.')}</li>
              </ol>
            </div>
          ) : (
            <div className="cosmicx-import-tutorial">
              <div className="head"><ClipboardList size={15} color="var(--accent-strong)" /> {tt("Cara salin link playlist Spotify", "How to copy a Spotify playlist link")}</div>
              <ol>
                <li>{tt("Buka playlist di aplikasi atau situs Spotify. Pastikan playlist-nya publik.", "Open the playlist on Spotify and make sure it is public.")}</li>
                <li>{tt('Ketuk titik tiga, pilih "Bagikan", lalu "Salin link playlist".', 'Tap the three dots, choose "Share", then "Copy link to playlist".')}</li>
                <li>{tt("Tempel link-nya di kotak di atas.", "Paste the link into the box above.")}</li>
              </ol>
              <div className="sub" style={{ fontSize: 12.5, marginTop: 8, color: "var(--ink-faint)" }}>
                {tt(
                  "Yang terbaca maksimal sekitar 100 lagu pertama. Tiap lagu dicocokkan ke YouTube Music, jadi proses ini bisa makan waktu setengah menit. Playlist buatan Spotify (Daily Mix, dll) belum didukung.",
                  "Up to about the first 100 songs are read. Each track is matched to YouTube Music, which can take around half a minute. Spotify-generated mixes (Daily Mix, etc.) aren\u2019t supported yet."
                )}
              </div>
            </div>
          )}

          <div className="cosmicx-import-actions">
            <button className="cosmicx-btn-primary" disabled={!url.trim() || resolving} onClick={handleResolve}>
              {resolving
                ? <><StarLoader size={20} color="currentColor" /> {sourceTab === "spotify" ? tt("Mencocokkan lagu...", "Matching songs...") : tt("Memuat...", "Loading...")}</>
                : <>{tt("Lanjutkan", "Continue")} <ArrowRight size={15} /></>}
            </button>
          </div>
        </div>
      )}

      {step === 2 && resolved && (
        <div>
          <div className="cosmicx-import-summary">
            {resolved.thumbnail ? (
              <img className="thumb" src={resolved.thumbnail} alt={resolved.title} />
            ) : (
              <div className="thumb-fallback"><ListMusic size={28} color="var(--ink-faint)" /></div>
            )}
            <div className="meta">
              <div className="title">{resolved.title}</div>
              <div className="sub">{resolved.author ? `${tt("oleh", "by")} ${resolved.author} \u00b7 ` : ""}{formatSongCount(resolved.count)}</div>
            </div>
          </div>

          {resolved.unmatched?.length > 0 && (
            <details className="cosmicx-import-tutorial" style={{ marginBottom: 12 }}>
              <summary style={{ cursor: "pointer", fontSize: 13.5 }}>
                {tt(`${resolved.unmatched.length} lagu nggak ketemu di YouTube Music dan akan dilewati`, `${resolved.unmatched.length} songs weren\u2019t found on YouTube Music and will be skipped`)}
              </summary>
              <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: 12.5, color: "var(--ink-faint)" }}>
                {resolved.unmatched.map((u, i) => (
                  <li key={i}>{u.title}{u.artist ? ` \u2014 ${u.artist}` : ""}</li>
                ))}
              </ul>
            </details>
          )}

          <div
            className={`cosmicx-import-option ${targetMode === "existing" ? "active" : ""} ${playlists.length === 0 ? "" : ""}`}
            onClick={() => playlists.length > 0 && setTargetMode("existing")}
            style={playlists.length === 0 ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
          >
            <div className="radio" />
            <div className="body">
              <div className="label">{tt("Tambah ke playlist yang sudah ada", "Add to an existing playlist")}</div>
              {playlists.length > 0 ? (
                <div onClick={(e) => e.stopPropagation()}>
                  <CustomSelect
                    className="cosmicx-full-select"
                    value={selectedPlaylistId}
                    options={playlists.map((pl) => ({ value: pl.id, label: pl.name }))}
                    onChange={(v) => { setTargetMode("existing"); setSelectedPlaylistId(v); }}
                  />
                </div>
              ) : (
                <div className="hint" style={{ fontSize: 12.5, color: "var(--ink-faint)" }}>{tt("Kamu belum punya playlist.", "You don\u2019t have any playlists yet.")}</div>
              )}
            </div>
          </div>

          <div className={`cosmicx-import-option ${targetMode === "new" ? "active" : ""}`} onClick={() => setTargetMode("new")}>
            <div className="radio" />
            <div className="body">
              <div className="label"><PlusCircle size={13} style={{ verticalAlign: -2, marginRight: 4 }} />{tt("Buat playlist baru", "Create a new playlist")}</div>
              <input
                className="cosmicx-input" style={{ marginBottom: 0 }}
                placeholder={tt("Nama playlist baru", "New playlist name")}
                value={newName}
                onClick={(e) => e.stopPropagation()}
                onFocus={() => setTargetMode("new")}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>
          </div>

          {commitError && <div className="cosmicx-import-error">{commitError}</div>}

          <div className="cosmicx-import-actions">
            <button className="cosmicx-btn-ghost" onClick={() => setStep(1)}><ArrowLeft size={15} /> {tt("Kembali", "Back")}</button>
            <button
              className="cosmicx-btn-primary"
              disabled={targetMode === "existing" ? !selectedPlaylistId : !newName.trim()}
              onClick={handleCommit}
            >
              {tt("Mulai Import", "Start Import")} <ArrowRight size={15} />
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          {committing || (!result && !commitError) ? (
            <div className="cosmicx-import-progress-wrap">
              <StarLoader size={48} />
              <div style={{ marginTop: 14, fontWeight: 600 }}>{tt(`Mengimpor ${resolved ? formatSongCount(resolved.count) : "lagu"}...`, `Importing ${resolved ? formatSongCount(resolved.count) : "songs"}...`)}</div>
              <div className="sub" style={{ fontSize: 12.5, color: "var(--ink-faint)", marginTop: 4 }}>{tt("Jangan tutup halaman ini dulu ya.", "Please keep this page open until it finishes.")}</div>
              <div className="cosmicx-import-progress-track"><div className="cosmicx-import-progress-fill" style={{ width: `${progress}%` }} /></div>
            </div>
          ) : commitError ? (
            <div className="cosmicx-import-success">
              <div className="icon" style={{ background: "color-mix(in srgb, var(--berry) 18%, transparent)" }}><Youtube size={30} color="var(--berry-strong)" /></div>
              <h2>{tt("Import gagal", "Import failed")}</h2>
              <p>{commitError}</p>
              <div className="actions">
                <button className="cosmicx-btn-ghost" onClick={() => setStep(2)}><ArrowLeft size={15} /> {tt("Kembali", "Back")}</button>
                <button className="cosmicx-btn-primary" onClick={handleCommit}>{tt("Coba lagi", "Try again")}</button>
              </div>
            </div>
          ) : (
            <div className="cosmicx-import-success">
              <div className="icon"><Check size={30} color="var(--accent-strong)" /></div>
              <h2>{tt("Import selesai", "Import complete")}</h2>
              <p>
                {tt(
                  `Berhasil mengimpor ${result.imported} dari ${result.total} lagu${result.skipped > 0 ? ` (${result.skipped} udah ada sebelumnya)` : ""}.`,
                  `Imported ${result.imported} of ${result.total} songs${result.skipped > 0 ? ` (${result.skipped} already existed)` : ""}.`
                )}
              </p>
              <div className="actions">
                <button className="cosmicx-btn-ghost" onClick={() => navigate("library")}>{tt("Selesai", "Done")}</button>
                <button className="cosmicx-btn-primary" onClick={() => navigate("playlist", { params: { id: result.playlistId } })}>
                  {tt("Buka playlist", "Open playlist")} <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}