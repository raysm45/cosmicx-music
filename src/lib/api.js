import { getPreferredAudioQuality, getPreferredAudioFormat, getPreferredAppleQuality } from "./audioFormat.js";

const DEFAULT_API_BASE = import.meta.env.VITE_API_BASE || "https://api.cosmicx.fun";

export const API_BASE = DEFAULT_API_BASE;

export const SOCKET_ORIGIN = DEFAULT_API_BASE;
export const SOCKET_PATH = "/socket.io";
let authToken = null;
export function setAuthToken(token) { authToken = token || null; }
export function getAuthToken() { return authToken; }
function withAuth(headers) {
  if (!authToken) return headers;
  return { ...(headers || {}), Authorization: `Bearer ${authToken}` };
}

async function throwApiError(res) {
  let message = `${res.status} ${res.statusText}`;
  let code = null;
  try {
    const data = await res.json();
    if (typeof data?.error === "string") message = data.error;
    else if (data?.error && typeof data.error === "object") {
      if (data.error.message) message = data.error.message;
      if (data.error.code) code = data.error.code;
    } else if (data?.message) {
      message = data.message;
    }
    if (!code && data?.code) code = data.code;
  } catch { }
  const err = new Error(message);
  err.status = res.status;
  if (code) err.code = code;
  throw err;
}

async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "include", headers: withAuth(undefined) });
  if (!res.ok) await throwApiError(res);
  return res.json();
}
async function apiGetPublic(path) {
  const res = await fetch(`${API_BASE}${path}`, { credentials: "omit" });
  if (!res.ok) await throwApiError(res);
  return res.json();
}
function fetchWithTimeout(url, opts = {}, timeoutMs = 0) {
  if (!timeoutMs || typeof AbortController === "undefined") return fetch(url, opts);
  const ctrl = new AbortController();
  const ext = opts.signal;
  if (ext) {
    if (ext.aborted) ctrl.abort(ext.reason);
    else ext.addEventListener("abort", () => ctrl.abort(ext.reason), { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(new Error("request timeout")), timeoutMs);
  return fetch(url, { ...opts, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

async function apiSend(path, method, body, opts = {}) {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers: withAuth(body ? { "Content-Type": "application/json" } : undefined),
    body: body ? JSON.stringify(body) : undefined,
    keepalive: !!opts.keepalive,
  }, opts.timeoutMs ?? 20000);
  if (!res.ok) await throwApiError(res);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}


/* ------------------------------------------------------------------
   Endpoint snapshot (home / browse / feeds / resolve).
   - Publik: tanpa cookie (credentials: "omit") supaya bisa di-cache CDN/browser; ETag/304 ditangani browser.
   - 503 + Retry-After = snapshot belum ada (build pertama) -> tunggu sebentar lalu ulangi.
   ------------------------------------------------------------------ */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function qs(params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const out = sp.toString();
  return out ? `?${out}` : "";
}
async function snapGet(path, { signal, nullOn404 = false, tries = 3, timeoutMs = 15000 } = {}) {
  for (let i = 0; i < tries; i++) {
    const res = await fetchWithTimeout(`${API_BASE}${path}`, { credentials: "omit", signal }, timeoutMs);
    if (res.ok) return res.json();
    if (res.status === 404 && nullOn404) return null;
    if (res.status === 503 && i < tries - 1) {
      const wait = Math.min(Math.max(Number(res.headers.get("Retry-After")) || 5, 1), 6);
      await sleep(wait * 1000);
      continue;
    }
    await throwApiError(res);
  }
  return null;
}

// Bentuk lagu yang dipakai UI lama: artist = nama (string), artistObj = objeknya.
const mapSong = (s) => ({
  ...s,
  artist: s.artist?.name ?? (typeof s.artist === "string" ? s.artist : null),
  artistObj: typeof s.artist === "object" && s.artist ? s.artist : null,
  thumbnail: s.thumbnail ?? s.cover ?? null,
  cover: s.cover ?? s.thumbnail ?? null,
  explicit: !!s.explicit,
});

const streamTicketCache = new Map();
const TICKET_MARGIN_S = 30;
const appleQualityCache = new Map();
const appleQualityPending = new Map();

export const Api = {
  discover: (seed, cursor, limit, type, feed) =>
    apiGet(`/api/discover?${seed ? `seed=${encodeURIComponent(seed)}&` : ""}cursor=${cursor || 0}&limit=${limit || 20}${type ? `&type=${encodeURIComponent(type)}` : ""}${feed ? `&feed=${encodeURIComponent(feed)}` : ""}`),
  forYou: (seed, cursor, limit, type) =>
    apiGet(`/api/discover/for-you?${seed ? `seed=${encodeURIComponent(seed)}&` : ""}cursor=${cursor || 0}&limit=${limit || 24}${type ? `&type=${encodeURIComponent(type)}` : ""}`),
  search: async (q, cursor) => {
    const res = await apiGet(`/api/search?q=${encodeURIComponent(q)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    const songs = Array.isArray(res) ? res : res?.songs || [];
    const extras = Array.isArray(res) ? {} : res;
    const mapped = songs.map(mapSong);
    mapped.nextCursor = Array.isArray(res) ? null : res?.nextCursor ?? null;
    mapped.artists = extras?.artists || [];
    mapped.albums = extras?.albums || [];
    mapped.videos = extras?.videos || [];
    mapped.playlists = extras?.playlists || [];
    mapped.top = extras?.top || null;
    return mapped;
  },
  suggestLive: async (q, signal) => {
    const res = await fetch(`${API_BASE}/api/search/suggest?q=${encodeURIComponent(q)}`, { credentials: "include", headers: withAuth(undefined), signal });
    if (!res.ok) await throwApiError(res);
    const data = await res.json();
    return { suggestions: Array.isArray(data?.suggestions) ? data.suggestions : [], titles: Array.isArray(data?.titles) ? data.titles : [] };
  },

  /* ----- Snapshot: Home / Browse / Feeds ----- */
  home: (region = "global", lang = "en", country, opts) =>
    snapGet(`/api/home${qs({ region, lang, country })}`, opts),
  homePersonal: (lang = "en") => apiGet(`/api/home/personal${qs({ lang })}`),
  browseCategories: (lang = "en", opts) => snapGet(`/api/browse/categories${qs({ lang })}`, opts),
  browseCategory: (slug, lang = "en", opts) =>
    snapGet(`/api/browse/category/${encodeURIComponent(slug)}${qs({ lang })}`, opts),
  browseShelf: (slug, shelfId, { cursor, limit, lang } = {}, opts) =>
    snapGet(`/api/browse/category/${encodeURIComponent(slug)}/shelf/${encodeURIComponent(shelfId)}${qs({ cursor, limit, lang })}`, opts),
  browseDecade: (slug, key, lang = "en", opts) =>
    snapGet(`/api/browse/category/${encodeURIComponent(slug)}/decade/${encodeURIComponent(key)}${qs({ lang })}`, opts),
  browseMeta: (opts) => snapGet("/api/browse/meta", opts),
  // name: explore | new-releases | best-albums | editors-picks | shorts
  feed: (name, { lang = "en", year, variant, cursor } = {}, opts) =>
    snapGet(`/api/feeds/${encodeURIComponent(name)}${qs({ lang, year, variant, cursor })}`, opts),

  /* ----- Resolve (judul/artis -> item lengkap; 404 => null) ----- */
  resolveTrack: ({ title, artist, album, duration } = {}) =>
    title ? snapGet(`/api/resolve/track${qs({ title, artist, album, duration: duration ? Math.round(duration) : undefined })}`, { nullOn404: true, tries: 1 }) : Promise.resolve(null),
  resolveTracks: async (tracks) => {
    const list = (tracks || []).slice(0, 25).map((t) => ({ title: t.title, artist: t.artist?.name ?? t.artist, album: t.album?.title ?? t.album, duration: t.duration }));
    if (!list.length) return [];
    const res = await apiSend("/api/resolve/tracks", "POST", { tracks: list });
    return Array.isArray(res?.tracks) ? res.tracks : [];
  },
  resolveAlbum: ({ title, artist, year } = {}) =>
    title ? snapGet(`/api/resolve/album${qs({ title, artist, year })}`, { nullOn404: true, tries: 1 }) : Promise.resolve(null),
  resolveArtist: ({ name, id } = {}) =>
    (name || id) ? snapGet(`/api/resolve/artist${qs({ name, id })}`, { nullOn404: true, tries: 1 }) : Promise.resolve(null),

  /* ----- Search baru (butuh login) ----- */
  searchQuick: (q, limit = 5, signal) =>
    fetch(`${API_BASE}/api/search/quick${qs({ q, limit })}`, { credentials: "include", headers: withAuth(undefined), signal })
      .then(async (res) => { if (!res.ok) await throwApiError(res); return res.json(); }),
  // Typeahead lagu: /api/search/quick (target p95 <= 120 ms); gagal -> pencarian lama. Bentuk hasil = Api.search().
  quickSongs: async function (q, limit = 5, signal) {
    try {
      const res = await this.searchQuick(q, limit, signal);
      return (res?.songs || []).map(mapSong);
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      return (await this.search(q)).slice(0, limit);
    }
  },
  // type: songs | playlists | artists | albums | videos | all
  searchTyped: (q, type, { cursor, limit } = {}) =>
    apiGet(`/api/search${qs({ q, type, cursor, limit })}`),

  artist: (q) => apiGet(`/api/artist?q=${encodeURIComponent(q)}`),
  artistQuick: (q) => apiGet(`/api/artist/quick?q=${encodeURIComponent(q)}`),
  appleMusicHero: (name, country = "us") =>
    apiGetPublic(`/api/apple-music/artist-hero?q=${encodeURIComponent(name)}&country=${encodeURIComponent(country)}&key=motionArtistSquare1x1`),
  appleMusicSearch: (q, limit = 5) =>
    apiGetPublic(`/api/apple-music/search?q=${encodeURIComponent(q)}&country=us&limit=${limit}`),
  appleMusicVideoUrl: (url) => `${API_BASE}/api/apple-music/video?u=${encodeURIComponent(url)}`,
  album: (id) => apiGet(`/api/album/${id}`),
  albumSearch: (q) => apiGet(`/api/album?q=${encodeURIComponent(q)}`),
  track: (id) => apiGet(`/api/track/${id}`),
  trackDescription: (videoId) =>
    apiGet(`/api/track/description?videoId=${encodeURIComponent(videoId || "")}`),
  similar: (args) =>
    apiGet(`/api/similar?${args.trackId ? `trackId=${encodeURIComponent(args.trackId)}` : `title=${encodeURIComponent(args.title)}&artist=${encodeURIComponent(args.artist || "")}`}`),

  animatedArtwork: (song, artist, refresh = false) => {
    const qs = new URLSearchParams({ song: song || "" });
    if (artist) qs.set("artist", artist);
    if (refresh) qs.set("refresh", "1");
    return apiGetPublic(`/api/artwork?${qs.toString()}`);
  },

  lyrics: ({ title, artist, album, duration }) => {
    const qs = new URLSearchParams({ title: title || "" });
    if (artist) qs.set("artist", artist);
    if (album) qs.set("album", album);
    if (duration) qs.set("duration", String(Math.round(duration)));
    return apiGet(`/api/lyrics?${qs.toString()}`);
  },

  async getStreamUrl(videoId, { prefetch = false, forceFresh = false, title = "", artist = "", format: formatOverride = "" } = {}) {
    if (!videoId) return null;
    const quality = getPreferredAudioQuality();
    const format = formatOverride || getPreferredAudioFormat();
    const appleQuality = getPreferredAppleQuality();
    const cacheKey = `${videoId}:${format}:${appleQuality || ""}`;
    const nowS = Math.floor(Date.now() / 1000);
    void prefetch;
    const cached = !forceFresh && streamTicketCache.get(cacheKey);
    if (cached && cached.expiresAt - TICKET_MARGIN_S > nowS) {
      return `${API_BASE}/api/s/${encodeURIComponent(cached.sid)}`;
    }
    const body = { videoId, quality, format };
    if (appleQuality) body.appleQuality = appleQuality;
    if (title) body.title = title;
    if (artist) body.artist = artist;
    const ticket = await apiSend("/api/stream-ticket", "POST", body, { timeoutMs: 15000 });
    if (!ticket?.sid) throw new Error("tiket stream kosong");
    streamTicketCache.set(cacheKey, ticket);
    return `${API_BASE}/api/s/${encodeURIComponent(ticket.sid)}`;
  },

  peekAppleQualities({ title = "", artist = "", videoId = "" } = {}) {
    const key = videoId ? `v:${videoId}` : `t:${String(title || "").trim().toLowerCase()}::${String(artist || "").trim().toLowerCase()}`;
    return appleQualityCache.has(key) ? appleQualityCache.get(key) : undefined;
  },

  async appleQualities({ title = "", artist = "", videoId = "" } = {}) {
    const cleanTitle = String(title || "").trim();
    if (!cleanTitle) return null;
    const cleanArtist = String(artist || "").trim();
    const cleanVid = String(videoId || "").trim();
    const key = cleanVid ? `v:${cleanVid}` : `t:${cleanTitle.toLowerCase()}::${cleanArtist.toLowerCase()}`;
    if (appleQualityCache.has(key)) return appleQualityCache.get(key);
    if (appleQualityPending.has(key)) return appleQualityPending.get(key);
    const params = new URLSearchParams({ title: cleanTitle });
    if (cleanArtist) params.set("artist", cleanArtist);
    if (cleanVid) params.set("videoId", cleanVid);
    const req = fetchWithTimeout(
      `${API_BASE}/api/apple/qualities?${params.toString()}`,
      { credentials: "include", headers: withAuth(undefined) },
      10000
    )
      .then(async (res) => {
        if (res.status === 404) {
          appleQualityCache.set(key, null);
          return null;
        }
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (data?.ok && Array.isArray(data.qualities) && data.qualities.length > 0) {
          appleQualityCache.set(key, data);
          return data;
        }
        appleQualityCache.set(key, null);
        return null;
      })
      .catch(() => null)
      .finally(() => {
        appleQualityPending.delete(key);
      });
    appleQualityPending.set(key, req);
    return req;
  },

  invalidateStreamTicket(videoId, format = "") {
    if (!videoId) return;
    if (format) {
      streamTicketCache.delete(`${videoId}:${format}`);
      return;
    }
    const prefix = `${videoId}:`;
    for (const k of streamTicketCache.keys()) {
      if (k.startsWith(prefix)) streamTicketCache.delete(k);
    }
  },

  async warmStream(url) {
    if (!url) return null;
    const u = url.includes("?") ? `${url}&warm=1` : `${url}?warm=1`;
    try {
      const res = await fetchWithTimeout(u, { method: "GET", cache: "no-store" }, 10000);
      if (!res.ok) return { ok: false, status: res.status };
      const data = await res.json().catch(() => null);
      return { ...(data && typeof data === "object" ? data : {}), ok: true, status: res.status };
    } catch {
      return null;
    }
  },

  // Laporan error pemutaran ke dev. Kontrak backend: POST /api/report/playback-error (body JSON dari
  // buildReportPayload), balas 204/200. Kalau endpoint belum ada (404/405) frontend berhenti mengirim otomatis
  // dan tombol "Laporkan" menyalin detail error ke clipboard sebagai cadangan.
  reportPlaybackError: (payload) => apiSend("/api/report/playback-error", "POST", payload, { keepalive: true }),

  async downloadSong(track, { format = "" } = {}) {
    const artistName = (typeof track?.artist === "string" ? track.artist : track?.artist?.name) || "";
    let videoId = track?.videoId;
    if (!videoId && track?.title) {
      try {
        const hit = await this.resolveTrack({ title: track.title, artist: artistName, album: track.album?.title, duration: track.duration });
        videoId = hit?.videoId || null;
      } catch { videoId = null; }
    }
    if (!videoId && track?.title) {
      try {
        const hits = await this.search(`${track.title} ${artistName}`.trim());
        videoId = hits?.[0]?.videoId || null;
      } catch { videoId = null; }
    }
    if (!videoId) videoId = track?.id;
    if (!videoId) throw new Error("videoId kosong");
    const url = await this.getStreamUrl(videoId, {
      title: track?.title || "",
      artist: artistName,
      format,
    });
    const a = document.createElement("a");
    a.href = url.includes("?") ? `${url}&dl=1` : `${url}?dl=1`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  },

  invalidateStreamTicket(videoId) {
    if (!videoId) return;
    for (const key of streamTicketCache.keys()) {
      if (key.startsWith(`${videoId}:`)) streamTicketCache.delete(key);
    }
  },
  async musicVideoStream(videoId) {
    if (!videoId) throw new Error("videoId kosong");
    const quality = getPreferredAudioQuality();
    const ticket = await apiSend("/api/stream-ticket", "POST", { videoId, quality, kind: "video" });
    if (!ticket?.sid) throw new Error("tiket video kosong");
    const sid = encodeURIComponent(ticket.sid);
    const url = `${API_BASE}/api/s/${sid}`;
    let type = "mp4";
    try {
      const meta = await apiGet(`/api/s/${sid}?meta=1`);
      if (meta?.ok && (meta.type === "hls" || meta.type === "mp4")) type = meta.type;
    } catch {}
    return { url, type };
  },

  trackAudioInfo: (videoId, format, qualityOverride = "") =>
    apiGet(`/api/track/audio-info?videoId=${encodeURIComponent(videoId || "")}&quality=${encodeURIComponent(qualityOverride || getPreferredAudioQuality())}&format=${encodeURIComponent(format || getPreferredAudioFormat())}`),

  flacAudioInfo: (videoId) =>
    apiGet(`/api/track/audio-info?videoId=${encodeURIComponent(videoId || "")}&format=flac&quality=full`),

  startFlacUpgrade: ({ videoId, title, artist }) =>
    apiSend("/api/flac/upgrade", "POST", { videoId, title, artist }),

  flacUpgradeStatus: (videoId) =>
    apiGet(`/api/flac/upgrade/status?videoId=${encodeURIComponent(videoId || "")}`),

  me: () => apiGet("/auth/me"),
  logout: () => {
    const p = apiSend("/auth/logout", "POST", undefined, { keepalive: true });
    setAuthToken(null);
    return p;
  },
  discordLoginUrl: () => `${API_BASE}/auth/discord`,
  googleLoginUrl: () => `${API_BASE}/auth/google`,

  likes: () => apiGet("/api/me/likes"),
  like: (videoId, meta) => apiSend(`/api/me/likes/${encodeURIComponent(videoId)}`, "POST", meta),
  unlike: (videoId) => apiSend(`/api/me/likes/${encodeURIComponent(videoId)}`, "DELETE"),
  followedArtists: () => apiGet("/api/me/artists"),
  followArtist: (artistId, meta) => apiSend(`/api/me/artists/${encodeURIComponent(artistId)}`, "POST", meta),
  unfollowArtist: (artistId) => apiSend(`/api/me/artists/${encodeURIComponent(artistId)}`, "DELETE"),
  savedAlbums: () => apiGet("/api/me/albums"),
  saveAlbum: (albumId, meta) => apiSend(`/api/me/albums/${encodeURIComponent(albumId)}`, "POST", meta),
  unsaveAlbum: (albumId) => apiSend(`/api/me/albums/${encodeURIComponent(albumId)}`, "DELETE"),
  history: (limit) => apiGet(`/api/me/history?limit=${limit || 50}`),
  addHistory: (videoId, meta) => apiSend("/api/me/history", "POST", { videoId, ...meta }),

  recentSearches: (limit) => apiGet(`/api/me/search-history/recent?limit=${limit || 10}`),
  suggestSearches: (q) => apiGet(`/api/me/search-history/suggest?q=${encodeURIComponent(q)}`),
  recordSearch: (query) => apiSend("/api/me/search-history", "POST", { query }),
  deleteSearch: (query) => apiSend(`/api/me/search-history/one?query=${encodeURIComponent(query)}`, "DELETE"),
  clearSearchHistory: () => apiSend("/api/me/search-history", "DELETE"),

  getSettings: () => apiGet("/api/me/settings"),
  putSettings: (patch) => apiSend("/api/me/settings", "PUT", patch),
  resetSettings: () => apiSend("/api/me/settings/reset", "POST"),

  playlists: () => apiGet("/api/playlists"),
  createPlaylist: (body) => apiSend("/api/playlists", "POST", body),
  playlist: (id) => apiGet(`/api/playlists/${id}`),
  ytPlaylist: (id) => apiGet(`/api/playlists/ytm/${encodeURIComponent(id)}`),
  updatePlaylist: (id, body) => apiSend(`/api/playlists/${id}`, "PATCH", body),
  addSong: (id, videoId, meta) => apiSend(`/api/playlists/${id}/songs`, "POST", { videoId, ...meta }),
  removeSong: (id, videoId) => apiSend(`/api/playlists/${id}/songs/${encodeURIComponent(videoId)}`, "DELETE"),
  deletePlaylist: (id) => apiSend(`/api/playlists/${id}`, "DELETE"),

  resolveYoutubeImport: (url) => apiSend("/api/import/youtube/resolve", "POST", { url }),
  commitYoutubeImport: (body) => apiSend("/api/import/youtube/commit", "POST", body),
  resolveSpotifyImport: (url) => apiSend("/api/import/spotify/resolve", "POST", { url }),

  publicRooms: () => apiGet("/api/rooms"),
};