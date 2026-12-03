import React, { useState, useEffect, useRef, useMemo } from "react";
import { Search, X, Clock, ArrowLeft, Mic, Music2, Globe, ChevronLeft, ChevronRight, Disc, Mic2 } from "lucide-react";
import { Api } from "../lib/api.js";
import { useUI } from "../context.jsx";
import { useRouter } from "../router.jsx";
import { TrackRow, HoverRail, SkeletonList, CardArtist, filterExplicit } from "../components.jsx";
import { AppleSection, TopResultCard, ArtistCircle, SongCell, AppleCard, VideoCard, AppleVideoPlayer, RecentCard, CategoryTile, BROWSE_CATEGORIES, categorySlug } from "./SearchApple.jsx";
import { loadArtistProfile, peekArtistProfile } from "../lib/artistProfile.js";
import { useAnimatedList } from "../lib/useAnimatedList.js";
import {
  debounce, isRelevantArtistMatch, cleanTrackTitleForLyrics,
  getRecentSearchThumbs, saveRecentSearchThumb, clearRecentSearchThumbs,
} from "../lib/utils.js";

function formatListenersCount(n, en = false) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num >= 1_000_000) {
    const val = (num / 1_000_000).toFixed(1).replace(/\.0$/, "");
    return en ? `${val}M monthly listeners` : `${val.replace(".", ",")} jt pendengar bulanan`;
  }
  if (num >= 1_000) {
    const val = Math.round(num / 1_000);
    return en ? `${val}K monthly listeners` : `${val} rb pendengar bulanan`;
  }
  return en ? `${num} monthly listeners` : `${num} pendengar bulanan`;
}

function mergeAlbums(...lists) {
  const out = [];
  const seenIds = new Set();
  const seenKeys = new Set();
  for (const list of lists) {
    for (const raw of list || []) {
      if (!raw || (!raw.id && !raw.title)) continue;
      const idKey = raw.id ? String(raw.id).trim().toLowerCase() : "";
      const artistName = typeof raw.artist === "string"
        ? raw.artist
        : (raw.artist?.name || raw.artistLine || "");
      const titleKey = `${String(raw.title || "").trim().toLowerCase()}|${String(artistName).trim().toLowerCase()}`;
      if ((idKey && seenIds.has(idKey)) || (raw.title && seenKeys.has(titleKey))) continue;
      if (idKey) seenIds.add(idKey);
      if (raw.title) seenKeys.add(titleKey);
      out.push({
        ...raw,
        id: raw.id || titleKey,
        title: raw.title || "Album",
        artist: typeof raw.artist === "string" ? { name: raw.artist } : (raw.artist || (artistName ? { name: artistName } : null)),
        artistLine: raw.artistLine || artistName || "",
        cover: raw.cover || raw.thumbnail || null,
        releaseDate: raw.releaseDate || raw.year || null,
        explicit: !!raw.explicit,
      });
    }
  }
  return out;
}

function renderLiveText(text, needle) {
  const i = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (i < 0) return text;
  const end = i + needle.length;
  return (
    <>
      {i > 0 && <b>{text.slice(0, i)}</b>}
      <span className="typed">{text.slice(i, end)}</span>
      {end < text.length && <b>{text.slice(end)}</b>}
    </>
  );
}

function normalizeVideo(v) {
  const id = v?.videoId || v?.id;
  if (!id) return null;
  const artistName = typeof v.artist === "string" ? v.artist : (v.artist?.name || v.artists?.[0]?.name || v.author?.name || (typeof v.author === "string" ? v.author : "") || "");
  return {
    ...v,
    id,
    videoId: id,
    title: v.title || "",
    cover: v.thumbnail || v.cover || null,
    artist: typeof v.artist === "string" ? { name: v.artist } : (v.artist || (artistName ? { name: artistName } : null)),
    artistName,
    explicit: !!v.explicit,
  };
}

function normalizePlaylist(p) {
  const id = p?.id || p?.playlistId || p?.browseId;
  if (!id) return null;
  return { ...p, id, title: p.title || p.name || "", cover: p.thumbnail || p.cover || null };
}

const EMPTY_LIVE = { q: "", suggestions: [], titles: [] };
const VOICE_BARS = 23;

export function SearchPage() {
  const { authUser, settings, t } = useUI();
  const { navigate, back } = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [noResults, setNoResults] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [recent, setRecent] = useState([]);
  const [recentThumbs, setRecentThumbs] = useState(() => getRecentSearchThumbs());
  const [suggestions, setSuggestions] = useState([]);
  const [lyricsMap, setLyricsMap] = useState({});
  const [checkingLyrics, setCheckingLyrics] = useState(false);
  const [artistHit, setArtistHit] = useState(null);
  const [artistHits, setArtistHits] = useState([]);
  const [albumHits, setAlbumHits] = useState([]);
  const [videoHits, setVideoHits] = useState([]);
  const [playlistHits, setPlaylistHits] = useState([]);
  const [videoModal, setVideoModal] = useState(null);
  const [topResult, setTopResult] = useState(null);
  const [activeTab, setActiveTab] = useState("all");
  const [topArtistDetail, setTopArtistDetail] = useState(null);
  const [artistProfiles, setArtistProfiles] = useState({});
  const [listening, setListening] = useState(false);
  const [heardText, setHeardText] = useState("");
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinelRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);

  const en = settings.language === "en";
  const tt = useMemo(() => {
    return (idText, enText) => (en ? enText : idText);
  }, [en]);

  const debouncedSuggest = useRef(debounce((q) => {
    if (!authUser || settings.searchHistoryEnabled === false) return;
    Api.suggestSearches(q).then(setSuggestions).catch(() => {});
  }, 60)).current;

  const requestSeqRef = useRef(0);

  const [liveData, setLiveData] = useState(EMPTY_LIVE);
  const liveSeqRef = useRef(0);
  const liveAbortRef = useRef(null);
  const liveCacheRef = useRef(new Map());
  const resultCacheRef = useRef(new Map());

  const rememberLive = (key, data) => {
    const cache = liveCacheRef.current;
    if (cache.size >= 80) cache.delete(cache.keys().next().value);
    cache.set(key, data);
  };

  const stopLive = () => {
    debouncedLiveSearch.cancel?.();
    liveAbortRef.current?.abort();
    liveSeqRef.current++;
  };

  const liveSearch = async (q) => {
    const trimmed = q.trim();
    if (!trimmed) { setLiveData(EMPTY_LIVE); return; }
    const key = trimmed.toLowerCase();
    const hit = liveCacheRef.current.get(key);
    if (hit) { setLiveData({ q: key, ...hit }); return; }

    liveAbortRef.current?.abort();
    const ctrl = new AbortController();
    liveAbortRef.current = ctrl;
    const seq = ++liveSeqRef.current;
    try {
      const data = await Api.suggestLive(trimmed, ctrl.signal);
      if (seq !== liveSeqRef.current) return;
      if (data.suggestions.length || data.titles.length) rememberLive(key, data);
      setLiveData({ q: key, ...data });
    } catch (err) {
      if (err?.name === "AbortError" || seq !== liveSeqRef.current) return;
      setLiveData({ q: key, suggestions: [], titles: [] });
    }
  };

  const prefetchResults = (q) => {
    const key = q.trim().toLowerCase();
    if (!key || resultCacheRef.current.has(key)) return;
    const entry = { results: null, artist: null, albums: null, promise: null };
    resultCacheRef.current.set(key, entry);
    if (resultCacheRef.current.size > 30) resultCacheRef.current.delete(resultCacheRef.current.keys().next().value);
    entry.promise = Promise.all([
      Api.search(q.trim()).catch(() => null),
      Api.artistQuick(q.trim()).catch(() => null),
      Api.albumSearch(q.trim()).catch(() => []),
    ]).then(([res, artist, albums]) => {
      if (!res && (!albums || !albums.length) && !artist) {
        resultCacheRef.current.delete(key);
        return;
      }
      entry.results = res || [];
      entry.artist = artist;
      entry.albums = Array.isArray(albums) ? albums : [];
    });
  };

  const debouncedLiveSearch = useRef(debounce((q) => { liveSearch(q); }, 60)).current;
  const debouncedPrefetch = useRef(debounce((q) => { prefetchResults(q); }, 350)).current;

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => () => { try { recognitionRef.current?.stop(); } catch { } }, []);
  useEffect(() => () => { liveAbortRef.current?.abort(); }, []);
  useEffect(() => {
    if (authUser && settings.searchHistoryEnabled !== false) Api.recentSearches(8).then(setRecent).catch(() => {});
  }, [authUser, settings.searchHistoryEnabled]);

  useEffect(() => {
    const initialQ = new URLSearchParams(window.location.search).get("q");
    if (initialQ && initialQ.trim()) {
      setQuery(initialQ);
      doSearch(initialQ);
    }
    const onPop = () => {
      const q = new URLSearchParams(window.location.search).get("q") || "";
      setQuery(q);
      if (q.trim()) doSearch(q);
      else {
        setResults([]); setHasSearched(false); setSearching(false);
        setArtistHit(null); setArtistHits([]); setAlbumHits([]); setVideoHits([]); setPlaylistHits([]); setTopResult(null);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const syncUrlQuery = (q) => {
    const url = new URL(window.location.href);
    if (q && q.trim()) url.searchParams.set("q", q.trim());
    else url.searchParams.delete("q");
    window.history.replaceState({}, "", url.pathname + url.search);
  };

  const applyResults = (trimmed, res, artist, extraAlbums = []) => {
    setSearching(false);
    const top = res?.top || null;
    setTopResult(top);
    const matchedQuickArtist = artist && isRelevantArtistMatch(artist.name, trimmed) ? artist : null;
    const topArtistCandidate = top?.kind === "artist" ? top : null;
    setArtistHit(matchedQuickArtist || topArtistCandidate || null);
    setResults(res || []);
    setNextCursor(res?.nextCursor || null);
    setArtistHits(Array.isArray(res?.artists) ? res.artists : []);
    const mergedAlbums = mergeAlbums(
      top?.kind === "album" ? [top] : [],
      Array.isArray(res?.albums) ? res.albums : [],
      extraAlbums
    );
    setAlbumHits(mergedAlbums);
    const vids = (Array.isArray(res?.videos) ? res.videos : []).map(normalizeVideo).filter(Boolean);
    const pls = (Array.isArray(res?.playlists) ? res.playlists : []).map(normalizePlaylist).filter(Boolean);
    setVideoHits(vids);
    setPlaylistHits(pls);
    const hasAny = (res && res.length > 0) || mergedAlbums.length > 0 || vids.length > 0 || pls.length > 0 || !!(matchedQuickArtist || topArtistCandidate) || (Array.isArray(res?.artists) && res.artists.length > 0);
    setNoResults(!hasAny);
    if (res && res[0] && res[0].videoId) {
      saveRecentSearchThumb(trimmed, res[0]);
      setRecentThumbs(getRecentSearchThumbs());
    }
  };

  const doSearch = async (q) => {
    const trimmed = q.trim();
    if (!trimmed) {
      setResults([]); setHasSearched(false); setSearching(false);
      setArtistHit(null); setArtistHits([]); setAlbumHits([]); setVideoHits([]); setPlaylistHits([]); setTopResult(null); setNextCursor(null);
      return;
    }
    const seq = ++requestSeqRef.current;
    setHasSearched(true);
    setNoResults(false);
    setSearchedQuery(trimmed);

    const key = trimmed.toLowerCase();
    let entry = resultCacheRef.current.get(key);
    if (!entry) { prefetchResults(trimmed); entry = resultCacheRef.current.get(key); }

    if (entry?.results) { applyResults(trimmed, entry.results, entry.artist, entry.albums); return; }
    setResults([]);
    setArtistHit(null);
    setArtistHits([]);
    setAlbumHits([]); setVideoHits([]); setPlaylistHits([]);
    setTopResult(null);
    setNextCursor(null);
    setSearching(true);

    try {
      await entry?.promise;
      if (seq !== requestSeqRef.current) return;
      if (entry?.results || entry?.albums?.length || entry?.artist) {
        applyResults(trimmed, entry.results || [], entry.artist, entry.albums || []);
        return;
      }
      setSearching(false);
      setResults([]);
      setNoResults(true);
      setNextCursor(null);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setSearching(false);
      setResults([]);
      setNoResults(true);
      setNextCursor(null);
    }
  };

  const loadMoreResults = async () => {
    if (loadingMore || !nextCursor) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    try {
      const more = await Api.search(searchedQuery, nextCursor);
      if (seq !== requestSeqRef.current) return;
      setResults((prev) => [...prev, ...(more || [])]);
      setNextCursor(more?.nextCursor || null);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setNextCursor(null);
    } finally {
      if (seq === requestSeqRef.current) setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (activeTab !== "all" && activeTab !== "songs") return undefined;
    const el = sentinelRef.current;
    if (!el) return undefined;
    const io = new IntersectionObserver((entries) => { if (entries[0].isIntersecting) loadMoreResults(); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [nextCursor, loadingMore, searchedQuery, activeTab]);

  const onChangeQuery = (val) => {
    setQuery(val);
    const trimmed = val.trim();
    if (!trimmed) {
      debouncedSuggest.cancel?.();
      debouncedPrefetch.cancel?.();
      stopLive();
      setSuggestions([]); setResults([]); setHasSearched(false); setSearching(false);
      setNextCursor(null); setArtistHit(null); setArtistHits([]); setAlbumHits([]); setVideoHits([]); setPlaylistHits([]); setTopResult(null);
      setLiveData(EMPTY_LIVE);
      return;
    }
    debouncedSuggest(trimmed);
    debouncedPrefetch(trimmed);
    const hit = liveCacheRef.current.get(trimmed.toLowerCase());
    if (hit) {
      stopLive();
      setLiveData({ q: trimmed.toLowerCase(), ...hit });
    } else {
      debouncedLiveSearch(val);
    }
  };

  const runSearch = (q) => {
    setQuery(q);
    setFocused(false);
    setSuggestions([]);
    debouncedSuggest.cancel?.();
    debouncedPrefetch.cancel?.();
    stopLive();
    setLiveData(EMPTY_LIVE);
    syncUrlQuery(q);
    if (authUser && settings.searchHistoryEnabled !== false) {
      Api.recordSearch(q).then(() => Api.recentSearches(8).then(setRecent)).catch(() => {});
    }
    doSearch(q);
  };

  const handleVoiceSearch = () => {
    if (listening) { stopVoiceSearch(); return; }
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = settings.language === "en" ? "en-US" : "id-ID";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => { setHeardText(""); setListening(true); };
    rec.onresult = (e) => {
      const res = e.results?.[0];
      const heard = res?.[0]?.transcript;
      if (!heard || !heard.trim()) return;
      setHeardText(heard.trim());
      if (res.isFinal) runSearch(heard.trim());
    };
    rec.onerror = () => { setListening(false); setHeardText(""); };
    rec.onend = () => { setListening(false); setHeardText(""); };
    recognitionRef.current = rec;
    try { rec.start(); } catch { setListening(false); }
  };

  const stopVoiceSearch = () => {
    try { recognitionRef.current?.stop(); } catch { }
    setListening(false);
    setHeardText("");
  };

  const showBrowse = !query.trim() && !hasSearched;

  const liveNeedle = query.trim().toLowerCase();
  const liveItems = useMemo(() => {
    if (!liveNeedle) return [];
    const out = [];
    const seen = new Set();
    const push = (text, kind) => {
      const clean = String(text || "").replace(/\s+/g, " ").trim();
      const key = clean.toLowerCase();
      if (!clean || seen.has(key) || !key.includes(liveNeedle)) return;
      seen.add(key);
      out.push({ id: key, text: clean, kind });
    };
    for (const sg of suggestions) push(sg.query, "history");
    let src = liveData;
    if (liveData.q !== liveNeedle) {
      for (let n = liveNeedle.length - 1; n >= 1; n--) {
        const pre = liveCacheRef.current.get(liveNeedle.slice(0, n));
        if (pre) { src = pre; break; }
      }
    }
    for (const sg of src.suggestions) push(sg, "suggest");
    for (const ti of src.titles) push(ti.title, "title");
    return out.slice(0, 12);
  }, [liveNeedle, suggestions, liveData]);

  const liveRowsRef = useRef([]);
  const liveRows = useMemo(() => {
    let next = liveItems;
    if (!next.length && liveNeedle && liveData.q === liveNeedle) {
      next = [{ id: "__enter__", text: query.trim(), kind: "enter" }];
    }
    const prev = liveRowsRef.current;
    const same = prev.length === next.length && prev.every((p, k) => p.id === next[k].id && p.text === next[k].text && p.kind === next[k].kind);
    if (same) return prev;
    liveRowsRef.current = next;
    return next;
  }, [liveItems, liveNeedle, liveData.q, query]);

  const { containerRef: liveBoxRef, rendered: liveRendered } = useAnimatedList(liveRows, { exitMs: 120, moveMs: 220, enterMs: 180, stagger: 14 });

  const allArtists = useMemo(() => {
    const out = [];
    const seenIds = new Set();
    const seenNames = new Set();
    const candidates = [
      artistHit,
      topResult?.kind === "artist" ? topResult : null,
      ...artistHits,
    ];
    for (const r of results.slice(0, 12)) {
      const aObj = r?.artist && typeof r.artist === "object" ? r.artist : (r?.artist ? { name: r.artist } : null);
      if (aObj?.name && isRelevantArtistMatch(aObj.name, searchedQuery)) {
        candidates.push(aObj);
      }
      if (Array.isArray(r?.artists)) {
        for (const ar of r.artists) {
          if (ar?.name && isRelevantArtistMatch(ar.name, searchedQuery)) candidates.push(ar);
        }
      }
    }
    for (const a of candidates.filter(Boolean)) {
      const idKey = String(a.id || "").toLowerCase();
      const nameKey = String(a.name || "").trim().toLowerCase();
      if (!idKey && !nameKey) continue;
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) continue;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      const cached = artistProfiles[idKey || nameKey] || peekArtistProfile(a) || null;
      out.push({
        ...a,
        id: a.id || cached?.id || a.name,
        image: a.image || a.avatar || cached?.avatar || cached?.image || null,
        banner: a.banner || cached?.banner || null,
        audience: a.audience || cached?.audience || (cached?.listeners ? formatListenersCount(cached.listeners, en) : null),
      });
    }
    return out;
  }, [artistHit, topResult, artistHits, results, searchedQuery, artistProfiles, en]);

  const topArtist = allArtists[0] || null;
  const otherArtists = allArtists.slice(1, 16);

  useEffect(() => {
    if (!topArtist) {
      setTopArtistDetail(null);
      return undefined;
    }
    let cancelled = false;
    setTopArtistDetail(null);
    const idOrName = topArtist.id || topArtist.name;
    Api.artist(idOrName)
      .then((detail) => {
        if (cancelled || !detail) return;
        setTopArtistDetail(detail);
        if (Array.isArray(detail.albums) && detail.albums.length > 0 && isRelevantArtistMatch(detail.name || topArtist.name, searchedQuery)) {
          setAlbumHits((prev) => mergeAlbums(prev, detail.albums));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [topArtist?.id, topArtist?.name, searchedQuery]);

  useEffect(() => {
    if (!allArtists.length) return undefined;
    let cancelled = false;
    allArtists.slice(0, 12).forEach((a) => {
      const k = String(a.id || a.name || "").toLowerCase();
      if (!k || (a.image && a.audience)) return;
      loadArtistProfile(a).then((prof) => {
        if (cancelled || !prof) return;
        setArtistProfiles((prev) => (prev[k] ? prev : { ...prev, [k]: prof }));
      });
    });
    return () => { cancelled = true; };
  }, [allArtists.length, searchedQuery]);

  const openArtist = (a) => {
    if (!a) return;
    navigate("artist", { params: { id: a.id || a.name } });
  };

  const list = useMemo(() => {
    const mapped = results.map((r) => (r.videoId ? {
      id: r.videoId,
      videoId: r.videoId,
      title: r.title,
      cover: r.cover || r.thumbnail,
      duration: r.duration || null,
      artist: typeof r.artist === "string" ? { name: r.artist } : (r.artist || null),
      artists: r.artists || null,
      album: r.album || null,
      explicit: !!r.explicit,
    } : r));
    return filterExplicit(mapped, settings);
  }, [results, settings]);

  useEffect(() => {
    if (!results.length) { setLyricsMap({}); setCheckingLyrics(false); return; }
    let cancelled = false;
    setLyricsMap({});
    setCheckingLyrics(true);
    const items = results.map((r) => (r.videoId ? { id: r.videoId, title: r.title, artist: typeof r.artist === "string" ? { name: r.artist } : (r.artist || null), artists: r.artists || null, duration: r.duration || null } : r));
    const found = {};
    const CONCURRENCY = 5;
    let cursor = 0;
    const worker = async () => {
      while (!cancelled && cursor < items.length) {
        const item = items[cursor++];
        try {
          const cleanedTitle = cleanTrackTitleForLyrics(item.title, item.artist?.name);
          const res = await Api.lyrics({ title: cleanedTitle, artist: item.artist?.name, duration: item.duration });
          found[item.id] = !!(res?.synced || res?.plain);
        } catch {
          found[item.id] = false;
        }
      }
    };
    Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker)).then(() => {
      if (!cancelled) { setLyricsMap({ ...found }); setCheckingLyrics(false); }
    });
    return () => { cancelled = true; };
  }, [results]);

  const sortedList = useMemo(() => {
    if (checkingLyrics) return list;
    return [...list].sort((a, b) => (lyricsMap[a.id] ? 0 : 1) - (lyricsMap[b.id] ? 0 : 1));
  }, [list, lyricsMap, checkingLyrics]);

  const visibleAlbums = useMemo(() => {
    if (settings.explicitContent === false) return albumHits.filter((a) => !a.explicit);
    return albumHits;
  }, [albumHits, settings.explicitContent]);

  // Top Results ala Apple Music: campuran lagu, album, dan artis (maks. 6), hasil paling relevan di depan.
  const topResults = useMemo(() => {
    const out = [];
    const seen = new Set();
    const push = (type, data) => {
      if (!data) return;
      const key = `${type}:${String(data.id || data.videoId || data.name || data.title).toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ type, data });
    };
    const top = topResult;
    if (top?.kind === "artist") push("artist", topArtist);
    else if (top?.kind === "album") push("album", visibleAlbums.find((a) => String(a.id) === String(top.id)) || top);
    else if (top) push("song", sortedList.find((tr) => (top.videoId && tr.videoId === top.videoId) || (top.id && tr.id === top.id)));
    const queues = [
      ["song", sortedList.slice(0, 4)],
      ["album", visibleAlbums.slice(0, 3)],
      ["artist", allArtists.slice(0, 2)],
    ];
    for (let i = 0; i < 4 && out.length < 6; i++) {
      for (const [type, q] of queues) {
        if (q[i]) push(type, q[i]);
        if (out.length >= 6) break;
      }
    }
    return out.slice(0, 6);
  }, [topResult, topArtist, sortedList, visibleAlbums, allArtists]);

  // Songs: kolom isi 3 lagu, geser ke samping (maks. 12 lagu di tab Semua).
  const songCols = useMemo(() => {
    const first = sortedList.slice(0, 12);
    const cols = [];
    for (let i = 0; i < first.length; i += 3) cols.push(first.slice(i, i + 3));
    return cols;
  }, [sortedList]);

  // Kartu "Terakhir Dicari": riwayat server (kalau login) digabung dengan thumbnail lokal, maks. 10.
  const recentItems = useMemo(() => {
    const thumbByQuery = new Map(recentThumbs.map((th) => [th.query.toLowerCase(), th]));
    const out = [];
    const seen = new Set();
    const add = (query) => {
      const key = String(query || "").trim().toLowerCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const th = thumbByQuery.get(key);
      out.push(th
        ? { query: th.query, title: th.title || th.query, sub: `${tt("Lagu", "Song")}${th.artist ? ` \u00b7 ${th.artist}` : ""}`, thumb: th.thumbnail }
        : { query: String(query).trim(), title: String(query).trim(), sub: tt("Pencarian", "Search"), thumb: null });
    };
    recent.forEach((r) => add(r.query));
    recentThumbs.forEach((th) => add(th.query));
    return out.slice(0, 10);
  }, [recent, recentThumbs, tt]);

  const clearAllRecent = () => {
    Api.clearSearchHistory().catch(() => {});
    setRecent([]);
    clearRecentSearchThumbs();
    setRecentThumbs([]);
  };

  const visibleVideos = useMemo(() => (settings.explicitContent === false ? videoHits.filter((v) => !v.explicit) : videoHits), [videoHits, settings.explicitContent]);

  return (
    <div className="cosmicx-view-enter">
      <div className="cosmicx-search-head-v2 sp-search-head">
        <div className="sp-search-nav">
          <button className="cosmicx-navbtn" onClick={() => back()} aria-label={t("previous")}><ChevronLeft size={16} /></button>
          <button className="cosmicx-navbtn" onClick={() => window.history.forward()} aria-label={t("next")}><ChevronRight size={16} /></button>
        </div>

        <div className="cosmicx-search-box-wrap-v2">
          <div className={`cosmicx-search-box-v2 sp-searchbox ${searching ? "is-loading" : ""}`}>
            <button type="button" className="sp-search-back" onClick={() => back()} aria-label={t("previous")}><ArrowLeft size={20} /></button>
            <Search size={18} className="sp-search-ico" />
            <input
              ref={inputRef} className="cosmicx-input" placeholder={tt("Cari", "Search")}
              value={query} onChange={(e) => onChangeQuery(e.target.value)}
              onFocus={() => setFocused(true)} onBlur={() => setTimeout(() => setFocused(false), 150)}
              onKeyDown={(e) => { if (e.key === "Enter" && query.trim()) runSearch(query.trim()); }}
            />
            {query ? (
              <button className="cosmicx-icon-btn sm" onClick={() => { onChangeQuery(""); syncUrlQuery(""); inputRef.current?.focus(); }} aria-label={t("clear")}><X size={15} /></button>
            ) : (
              <button className={`cosmicx-icon-btn sm ${listening ? "active" : ""}`} onClick={handleVoiceSearch} aria-label={listening ? t("stopVoiceSearch") : t("searchWithVoice")}><Mic size={16} /></button>
            )}
          </div>
        </div>
      </div>

      {hasSearched && !searching && (
        <div className="cosmicx-search-tabs" role="tablist" aria-label={tt("Filter pencarian", "Search filters")}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "all"}
            className={`cosmicx-search-tab ${activeTab === "all" ? "active" : ""}`}
            onClick={() => setActiveTab("all")}
          >
            {tt("Semua", "All")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "songs"}
            className={`cosmicx-search-tab ${activeTab === "songs" ? "active" : ""}`}
            onClick={() => setActiveTab("songs")}
          >
            <Music2 size={14} />
            <span>{tt("Lagu", "Songs")}</span>
            {sortedList.length > 0 && <span className="cnt">{sortedList.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "albums"}
            className={`cosmicx-search-tab ${activeTab === "albums" ? "active" : ""}`}
            onClick={() => setActiveTab("albums")}
          >
            <Disc size={14} />
            <span>{tt("Album", "Albums")}</span>
            {visibleAlbums.length > 0 && <span className="cnt">{visibleAlbums.length}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "artists"}
            className={`cosmicx-search-tab ${activeTab === "artists" ? "active" : ""}`}
            onClick={() => setActiveTab("artists")}
          >
            <Mic2 size={14} />
            <span>{t("artistLabel")}</span>
            {allArtists.length > 0 && <span className="cnt">{allArtists.length}</span>}
          </button>
        </div>
      )}

      {query.trim() && !hasSearched && (
        <div className="cosmicx-live-title-list" role="listbox" aria-label={t("searchPlaceholder")}>
          <div className="cosmicx-live-rows" ref={liveBoxRef}>
            {liveRendered.map((e) => {
              const it = e.item;
              const Icon = it.kind === "history" ? Clock : it.kind === "title" ? Music2 : Search;
              const style = e.leaving && e.rect ? { top: e.rect.top, left: e.rect.left, width: e.rect.width } : undefined;
              return (
                <button
                  key={e.key}
                  type="button"
                  role="option"
                  data-key={e.key}
                  data-leaving={e.leaving ? "true" : undefined}
                  className={`cosmicx-live-title-row${e.leaving ? " is-leaving" : ""}`}
                  style={style}
                  tabIndex={e.leaving ? -1 : 0}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => runSearch(it.text)}
                >
                  <Icon size={15} color="var(--ink-faint)" />
                  <span className="txt">
                    {it.kind === "enter" ? `${tt("Cari", "Search for")} “${it.text}”` : renderLiveText(it.text, liveNeedle)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showBrowse && (
        <>
          {recentItems.length > 0 && (
            <section className="sa-section">
              <div className="sa-head-row">
                <h2 className="sa-title"><span>{tt("Terakhir Dicari", "Recently Searched")}</span></h2>
                <button type="button" className="sa-clear" onClick={clearAllRecent}>{tt("Hapus", "Clear")}</button>
              </div>
              <div className="sa-recent-grid">
                {recentItems.map((it) => <RecentCard key={it.query} item={it} onOpen={runSearch} />)}
              </div>
            </section>
          )}

          <section className="sa-section">
            <h2 className="sa-title"><span>{tt("Jelajahi Kategori", "Browse Categories")}</span></h2>
            <div className="sa-cat-grid">
              {BROWSE_CATEGORIES.map((c) => <CategoryTile key={c.label} cat={c} onOpen={(_q, cat) => navigate("category", { params: { slug: categorySlug(cat.label) } })} en={en} />)}
            </div>
          </section>
        </>
      )}

      {hasSearched && searching && (
        <div aria-busy="true" aria-live="polite">
          <section className="cosmicx-section" style={{ marginTop: 0 }}>
            <div className="cosmicx-skeleton" style={{ width: 90, height: 16, borderRadius: 6, marginBottom: 14 }} />
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <div className="cosmicx-skeleton" style={{ width: 84, height: 84, borderRadius: "50%", flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <div className="cosmicx-skel-line cosmicx-skeleton" style={{ height: 18, width: "40%", marginBottom: 10 }} />
                <div className="cosmicx-skel-line w35 cosmicx-skeleton" style={{ height: 12 }} />
              </div>
            </div>
          </section>
          <SkeletonList count={8} />
        </div>
      )}

      {hasSearched && !searching && activeTab === "all" && (
        <>
          {topResults.length > 0 && (
            <AppleSection title={tt("Hasil Teratas", "Top Results")}>
              <div className="sa-top-grid">
                {topResults.map((it) => (
                  <TopResultCard key={`${it.type}-${it.data.id || it.data.videoId || it.data.name || it.data.title}`} item={it} />
                ))}
              </div>
            </AppleSection>
          )}

          {allArtists.length > 0 && (
            <AppleSection title={tt("Artis", "Artists")} onMore={() => setActiveTab("artists")}>
              <HoverRail className="sa-artists-rail">
                {allArtists.slice(0, 16).map((a) => <ArtistCircle key={a.id || a.name} artist={a} />)}
              </HoverRail>
            </AppleSection>
          )}

          {visibleAlbums.length > 0 && (
            <AppleSection title={tt("Album", "Albums")} onMore={() => setActiveTab("albums")}>
              <HoverRail className="sa-albums-rail">
                {visibleAlbums.slice(0, 12).map((alb) => (
                  <AppleCard key={alb.id || alb.title} kind="album" item={alb} />
                ))}
              </HoverRail>
            </AppleSection>
          )}

          {songCols.length > 0 && (
            <AppleSection title={tt("Lagu", "Songs")} onMore={() => setActiveTab("songs")}>
              <HoverRail className="sa-songs-rail">
                {songCols.map((col, ci) => (
                  <div key={ci} className="sa-song-col">
                    {col.map((tr) => <SongCell key={tr.id} track={tr} />)}
                  </div>
                ))}
              </HoverRail>
            </AppleSection>
          )}

          {playlistHits.length > 0 && (
            <AppleSection title={tt("Playlist", "Playlists")}>
              <HoverRail className="sa-albums-rail">
                {playlistHits.slice(0, 12).map((pl) => <AppleCard key={pl.id} kind="playlist" item={pl} />)}
              </HoverRail>
            </AppleSection>
          )}

          {visibleVideos.length > 0 && (
            <AppleSection title={tt("Video Musik", "Music Videos")}>
              <HoverRail className="sa-videos-rail">
                {visibleVideos.slice(0, 12).map((v) => <VideoCard key={v.id} video={v} onOpen={setVideoModal} />)}
              </HoverRail>
            </AppleSection>
          )}
        </>
      )}

      {hasSearched && !searching && activeTab === "songs" && (
        sortedList.length > 0 ? (
          <div>
            {sortedList.map((tr, i) => (
              <TrackRow key={`${tr.id}-${i}`} track={tr} index={i} list={sortedList} queueMode="radio" source={{ type: "search" }} />
            ))}
            {nextCursor && <div ref={sentinelRef} style={{ height: 1 }} />}
          </div>
        ) : (
          <div className="cosmicx-empty"><Music2 size={34} color="var(--ink-faint)" /><div className="title">{t("noResults")}</div><div className="sub">{t("noResultsSub")}</div></div>
        )
      )}

      {hasSearched && !searching && activeTab === "albums" && (
        visibleAlbums.length > 0 ? (
          <section className="cosmicx-section" style={{ marginTop: 0 }}>
            <div className="sa-grid">
              {visibleAlbums.map((alb) => (
                <AppleCard key={alb.id || alb.title} kind="album" item={alb} />
              ))}
            </div>
          </section>
        ) : (
          <div className="cosmicx-empty"><Disc size={34} color="var(--ink-faint)" /><div className="title">{tt("Tidak ada album ditemukan", "No albums found")}</div><div className="sub">{t("noResultsSub")}</div></div>
        )
      )}

      {hasSearched && !searching && activeTab === "artists" && (
        allArtists.length > 0 ? (
          <>
            <section className="cosmicx-section">
              <div className="cosmicx-section-head">
                <h2 className="cosmicx-section-title">{tt("Semua Artis", "All Artists")}</h2>
              </div>
              <div className="cosmicx-grid">
                {allArtists.map((a) => (
                  <CardArtist key={a.id || a.name} artist={a} />
                ))}
              </div>
            </section>
          </>
        ) : (
          <div className="cosmicx-empty"><Mic2 size={34} color="var(--ink-faint)" /><div className="title">{tt("Tidak ada artis ditemukan", "No artists found")}</div><div className="sub">{t("noResultsSub")}</div></div>
        )
      )}

      {hasSearched && !searching && noResults && sortedList.length === 0 && visibleAlbums.length === 0 && allArtists.length === 0 && (
        <div className="cosmicx-empty"><Search size={34} color="var(--ink-faint)" /><div className="title">{t("noResults")}</div><div className="sub">{t("noResultsSub")}</div></div>
      )}

      {videoModal && <AppleVideoPlayer video={videoModal} onClose={() => setVideoModal(null)} />}

      {listening && (
        <div className="cosmicx-voice-overlay">
          <div className="cosmicx-voice-backdrop" onClick={stopVoiceSearch} />
          <div className="cosmicx-voice-sheet">
            <div className="cosmicx-voice-handle" />
            <div className="cosmicx-voice-lang"><Globe size={14} /><span>{settings.language === "en" ? "English (United States)" : "Bahasa Indonesia (Indonesia)"}</span></div>
            <div className="cosmicx-voice-title">{tt("Dengerin, ya…", "Listening…")}</div>
            <div className="cosmicx-voice-stage">
              <div className="cosmicx-voice-wave" aria-hidden="true">
                {Array.from({ length: VOICE_BARS }, (_, i) => {
                  const mid = (VOICE_BARS - 1) / 2;
                  const amp = 0.28 + 0.72 * Math.cos(((i - mid) / mid) * (Math.PI / 2.2));
                  return <i key={i} style={{ "--amp": amp.toFixed(2), "--d": `${(0.7 + ((i * 37) % 9) * 0.07).toFixed(2)}s`, "--dl": `${(-((i * 53) % 10) * 0.11).toFixed(2)}s` }} />;
                })}
              </div>
              <button className="cosmicx-voice-orb" onClick={stopVoiceSearch} aria-label={tt("Batalkan", "Cancel")}>
                <span className="blob" /><span className="blob b2" /><Mic size={26} />
              </button>
            </div>
            {heardText
              ? <div className="cosmicx-voice-heard">{heardText}</div>
              : <span className="cosmicx-voice-hint">{tt("Ketuk mic buat berhenti", "Tap the mic to stop")}</span>}
          </div>
        </div>
      )}
    </div>
  );
}