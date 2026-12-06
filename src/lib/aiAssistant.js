import { API_BASE, Api, getAuthToken } from "./api.js";

/* ------------------------------------------------------------------ *
 *  AI Assistant engine (v2)
 *
 *  Alur satu giliran:
 *    user -> POST /api/ai-chat -> model balas teks "thought" + tool_calls
 *         -> tool dieksekusi di browser (web_search, find_songs, playlist, ...)
 *         -> hasil dikirim balik -> ulangi sampai model membalas tanpa tool_calls
 *
 *  Setiap langkah dilaporkan lewat opts.onEvent supaya UI bisa menampilkan
 *  proses "berpikir" ala Claude. Kontrak ke backend ada di AI_BACKEND.md.
 * ------------------------------------------------------------------ */

const AI_ENDPOINT = `${API_BASE}/api/ai-chat`;
const MAX_ROUNDS = 24;            // riset + cocokkan lagu + buat playlist butuh banyak putaran
const KEEP_TURNS = 6;             // berapa giliran user terakhir yang dikirim ulang ke model
const OLD_TOOL_RESULT_MAX = 700;  // hasil tool lama (web page dll) dipangkas supaya token tidak bengkak
const FIND_CONCURRENCY = 4;
const MAX_FIND_QUERIES = 40;
const WEB_TEXT_MAX = 8000;

// Tool yang aman dijalankan paralel (tidak mengubah state apa pun).
const READ_ONLY_TOOLS = new Set([
  "web_search", "read_webpage", "find_songs", "search_tracks", "search_albums",
  "get_similar_tracks", "get_lyrics", "list_playlists", "list_liked_tracks",
  "get_recently_played", "get_playlist_tracks", "get_queue",
]);

const tr = (lang, id, en) => (lang === "en" ? en : id);
const clip = (s, n) => { const v = String(s ?? ""); return v.length > n ? `${v.slice(0, n)}…` : v; };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

function abortError() { const e = new Error("aborted"); e.name = "AbortError"; return e; }
function throwIfAborted(signal) { if (signal?.aborted) throw abortError(); }

/* ------------------------- cache track lintas giliran ------------------------- */

// Cache track_id -> track dipakai bersama SEMUA giliran (bukan per giliran seperti dulu),
// supaya model masih bisa memakai track_id yang didapat di pesan sebelumnya. Sebelumnya
// cache dibuat baru tiap giliran, jadi id lama seperti hasil find_songs kemarin langsung
// "tidak dikenali" walau model masih mengingatnya. Kunci selalu di-string-kan karena model
// kadang mengirim id sebagai angka. Ukurannya dibatasi supaya tidak tumbuh tanpa henti.
const TRACK_CACHE_MAX = 500;
class TrackCache extends Map {
  set(key, value) {
    if (key == null) return this;
    const k = String(key);
    if (super.has(k)) super.delete(k);
    const res = super.set(k, value);
    if (super.size > TRACK_CACHE_MAX) super.delete(super.keys().next().value);
    return res;
  }
  get(key) { return key == null ? undefined : super.get(String(key)); }
  has(key) { return key == null ? false : super.has(String(key)); }
}
const SHARED_TRACK_CACHE = new TrackCache();

/* ------------------- deteksi klaim aksi tanpa tool (anti-halu) ------------------- */

// Model kadang menulis "I'll start playing your X playlist now" / "Playlist sudah dibuat"
// TANPA benar-benar memanggil tool, lalu teks itu dianggap jawaban akhir dan UI hanya
// menampilkan janji — playlist tidak pernah diputar/dibuat. Kelompok di bawah memetakan
// frasa klaim ke tool yang seharusnya jalan; kalau tidak ada satu pun yang jalan, kita
// tolak jawaban itu dan dorong model mengeksekusi. Sengaja butuh frasa orang pertama
// ("aku/saya/i'll") supaya penjelasan biasa tidak ikut kena.
const CLAIM_GROUPS = [
  {
    re: /\b(i'?ll (play|start|put on)|i will play|i'?m (now )?playing|i have started playing|playing (it|them|that|your|the|now)|now playing|let me play|start playing|mulai (mem)?utar|akan (mem)?utar|sedang memutar|lagi (muter|mutar|memutar)|(udah|sudah) (aku )?(putar|muter|mutar)|diputar sekarang)\b/i,
    tools: ["play_track", "play_playlist", "play_album"],
  },
  {
    re: /\b(i'?ve (created|made|built) (a|the|your)|i have (created|made|built)|created (a|the|your) playlist|made (you )?a playlist|playlist[^.!?]{0,30}(sudah|telah) (dibuat|dibikin|jadi)|(sudah|telah) (aku |saya )?(buat|buatkan|bikin|bikinin) playlist|(aku|saya) (buatkan|bikinin|bikin|buat) playlist|playlist-nya (udah |sudah )?(jadi|kelar))\b/i,
    tools: ["create_playlist_with_tracks"],
  },
  {
    re: /\b(i'?ve (added|put|stuck|queued)|i have (added|put|queued)|added (it|them|those|the songs)|(sudah|telah) (aku |saya )?(tambahkan|masukkan|tambahin|masukin)|(aku|saya) (tambahkan|masukkan|tambahin|masukin)[^.!?]{0,20}(playlist|antrean|queue)|(dimasukkan|ditambahkan|masuk) ke (playlist|antrean|queue))\b/i,
    tools: ["create_playlist_with_tracks", "add_to_existing_playlist", "add_to_queue"],
  },
  {
    re: /\b(i'?ve (liked|favorited)|i have (liked|favorited)|(sudah|telah) (aku |saya )?(sukai|like)|(aku|saya) (sukai|like) lagu)\b/i,
    tools: ["like_track", "unlike_track"],
  },
  {
    re: /\b(i'?ve (deleted|removed)|i have (deleted|removed)|(sudah|telah) (aku |saya )?(hapus|menghapus)|(aku|saya) (hapus|mengeluarkan)[^.!?]{0,20}(playlist|lagu|antrean|queue)|(dihapus|dikeluarkan) dari (playlist|antrean|queue))\b/i,
    tools: ["delete_playlist", "remove_track_from_playlist", "remove_from_queue"],
  },
];

/** Daftar tool yang "diklaim" sudah/akan dijalankan di teks, tapi belum benar-benar jalan. */
export function unexecutedClaims(text, executed) {
  const t = String(text || "").trim();
  if (!t || t.length > 1500) return [];
  // Pertanyaan murni bukan klaim aksi.
  if (/\?\s*$/.test(t) || /^(mau|apakah|do you|should i|shall i|would you|kamu mau)/i.test(t)) return [];
  const missing = new Set();
  for (const g of CLAIM_GROUPS) {
    if (!g.re.test(t)) continue;
    if (!g.tools.some((n) => executed.has(n))) g.tools.forEach((n) => missing.add(n));
  }
  return [...missing];
}

const claimNudge = (lang) =>
  tr(
    lang,
    "Kamu baru saja menulis seolah sudah/akan melakukan sesuatu, tapi tidak ada tool yang benar-benar dijalankan. JANGAN menulis janji atau ringkasan — panggil tool yang tepat SEKARANG di giliran ini, baru setelah itu beri hasilnya ke user.",
    "You just wrote as if you did/will do something, but no tool actually ran. Do NOT write a promise or a summary — call the correct tool NOW in this turn, then report the outcome to the user.",
  );

/* ---------------------------- helpers lagu ---------------------------- */

function toTrack(raw) {
  if (!raw) return null;
  const id = raw.video_id || raw.videoId || raw.id;
  if (!id) return null;
  return {
    id,
    videoId: id,
    title: raw.title,
    cover: raw.cover || raw.thumbnail || null,
    artist:
      typeof raw.artist === "string"
        ? { name: raw.artist }
        : raw.artist || (raw.artist_name ? { name: raw.artist_name } : null),
    album: raw.album || null,
    duration: raw.duration || null,
  };
}

function fromSearchRow(r) {
  const id = r?.videoId || r?.id;
  if (!id) return null;
  return {
    id,
    videoId: id,
    title: r.title,
    cover: r.cover || r.thumbnail || null,
    artist: typeof r.artist === "string" ? { name: r.artist } : (r.artist || null),
    album: r.album || null,
    duration: r.duration || null,
  };
}

const artistName = (t) => (typeof t?.artist === "string" ? t.artist : t?.artist?.name) || "";

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const NOISE_RE = /\b(karaoke|instrumental|cover|remix|slowed|sped up|reverb|nightcore|8d|tribute|8 bit)\b/;
const STOP_TOKENS = new Set(["official", "video", "audio", "lyric", "lyrics", "mv", "feat", "ft", "the"]);

/**
 * Pilih hasil pencarian katalog yang paling cocok dengan "Artis - Judul".
 * Versi lama cuma menghitung kemiripan semua token dengan ambang 0.5 dan cuma
 * "mengurangi skor" untuk versi noise — akibatnya hasil seperti "Chen - 9" bisa
 * nyangkut ke "Skydog (feat. Phil Chen)" milik Ben Sher (confidence 0.5) dan lagu
 * sampah ikut masuk playlist. Sekarang: noise dibuang, nama artis wajib nyantol,
 * dan ambang dinaikkan. Lebih baik dapat lebih sedikit lagu yang benar.
 */
export function pickBest(query, rows) {
  const qNorm = norm(query);
  const qTokens = qNorm.split(" ").filter((t) => t && !STOP_TOKENS.has(t));
  if (!qTokens.length) return null;
  const qHasNoise = NOISE_RE.test(qNorm);

  // Pisahkan "Artis - Judul" supaya artis bisa divalidasi terpisah dari judul.
  const parts = String(query).split(/\s+[-\u2013\u2014]\s+/);
  const hasArtist = parts.length > 1;
  const artistTokens = hasArtist ? norm(parts[0]).split(" ").filter((t) => t && !STOP_TOKENS.has(t)) : [];
  const titleTokens = hasArtist
    ? norm(parts.slice(1).join(" ")).split(" ").filter((t) => t && !STOP_TOKENS.has(t))
    : qTokens;

  const ratio = (tokens, hayTokens, hay) => {
    if (!tokens.length) return 0;
    let hit = 0;
    for (const t of tokens) if (hayTokens.has(t) || (t.length >= 4 && hay.includes(t))) hit += 1;
    return hit / tokens.length;
  };

  let best = null;
  (rows || []).slice(0, 10).forEach((row, idx) => {
    const track = fromSearchRow(row);
    if (!track) return;
    const hayArtist = norm(artistName(track));
    const hayTitle = norm(track.title || "");
    const hay = `${hayTitle} ${hayArtist}`;
    const hayTokens = new Set(hay.split(" "));

    // Versi noise (karaoke/cover/instrumental/slowed/...) langsung dibuang,
    // kecuali user memang memintanya.
    if (!qHasNoise && NOISE_RE.test(hay)) return;

    const titleRatio = ratio(titleTokens, hayTokens, hayTitle);
    const artistRatio = artistTokens.length
      ? ratio(artistTokens, new Set(hayArtist.split(" ")), hayArtist)
      : null;
    const allRatio = ratio(qTokens, hayTokens, hay);

    let score = artistRatio === null ? allRatio : titleRatio * 0.6 + artistRatio * 0.4;
    if (artistRatio !== null && artistRatio < 0.5) score -= 0.3; // artis beda = penalti berat
    if (titleRatio < 0.5) score -= 0.2;
    score -= idx * 0.01; // seri: urutan relevansi dari backend jadi tie-breaker
    if (!best || score > best.score) best = { track, score };
  });
  return best && best.score >= 0.6 ? best : null;
}

/* ---------------------------- jaringan ---------------------------- */

async function aiGet(path, signal) {
  const token = getAuthToken();
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: "include",
    signal,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const raw = data?.error?.message || data?.error || `${res.status} ${res.statusText}`;
    const err = new Error(typeof raw === "string" ? raw : JSON.stringify(raw));
    err.status = res.status;
    throw err;
  }
  return data;
}

async function resolveTrack(trackId, trackCache, ctx = null, hint = null) {
  const cached = trackCache.get(trackId);
  if (cached) return cached;
  // Id yang tidak ada di cache (mis. hasil pesan sebelumnya) masih bisa diselamatkan
  // dengan mengambil detailnya langsung ke backend.
  if (trackId != null && String(trackId).trim()) {
    try {
      const detail = await Api.track(trackId);
      const track = toTrack(detail);
      if (track) { trackCache.set(track.id, track); return track; }
    } catch { /* lanjut ke tebakan judul */ }
  }
  // Jalan terakhir: cari ulang di katalog dari judul/artis yang disebut model.
  const title = String(hint?.title || hint?.name || "").trim();
  if (ctx?.search && title) {
    const artist = String(hint?.artist || "").trim();
    try {
      const rows = await ctx.search(`${artist ? `${artist} ` : ""}${title}`.trim());
      const best = pickBest(artist ? `${artist} - ${title}` : title, rows);
      if (best) { trackCache.set(best.track.id, best.track); return best.track; }
    } catch { /* menyerah dengan tenang */ }
  }
  return null;
}

const RETRYABLE_SEARCH = new Set([408, 425, 429, 500, 502, 503, 504]);

/** Pencarian katalog dengan backoff: /api/search punya rate limit, dan dulu error
 *  "terlalu banyak permintaan" langsung dipakai apa adanya sehingga satu putaran AI
 *  terbuang cuma buat gagal. Sekarang diulang diam-diam dulu. */
async function searchWithRetry(searchFn, query, signal) {
  let wait = 700;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await searchFn(query);
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      const status = Number(e?.status) || 0;
      if (attempt >= 2 || !(status === 0 || RETRYABLE_SEARCH.has(status))) throw e;
      await sleep(wait, signal);
      wait *= 2;
    }
  }
}

/** Tambah banyak lagu ke playlist tanpa spam toast, dengan hitungan akurat. */
async function bulkAddToPlaylist(playlistId, ids, ctx, env) {
  const unique = [...new Set((ids || []).map(String))];
  let added = 0;
  const failed = [];
  const unknown = [];
  for (const id of unique) {
    throwIfAborted(env.signal);
    let track = env.trackCache.get(id);
    if (!track) track = await resolveTrack(id, env.trackCache, ctx);
    if (!track) { unknown.push(id); continue; }
    try {
      await Api.addSong(playlistId, track.videoId || track.id, {
        title: track.title,
        artistName: artistName(track) || null,
        thumbnail: track.cover,
        albumId: track.album?.id || null,
        albumTitle: track.album?.title || null,
        duration: track.duration,
        explicit: !!track.explicit,
      });
      added += 1;
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      failed.push(id);
    }
  }
  // sinkronkan state playlist di UI sekali saja
  try {
    const detail = await Api.playlist(playlistId);
    if (detail && ctx.setPlaylistDetail) ctx.setPlaylistDetail(detail);
    else ctx.refreshPlaylists?.();
  } catch { ctx.refreshPlaylists?.(); }
  return { added, failed, unknown };
}

/** State playlist di context bisa masih kosong (mis. user belum membuka Library),
 *  padahal datanya ada di server — jadi ambil dari API kalau state kosong. */
async function loadPlaylists(ctx) {
  const current = Array.isArray(ctx.playlists) ? ctx.playlists : [];
  if (current.length) return current;
  try {
    const rows = await Api.playlists();
    const list = Array.isArray(rows) ? rows : [];
    if (list.length) ctx.refreshPlaylists?.();
    return list;
  } catch {
    return current;
  }
}

/* ---------------------------- eksekusi tool ---------------------------- */

async function executeTool(name, input, ctx, env, callId) {
  const { trackCache, signal, lang, emit } = env;
  try {
    throwIfAborted(signal);

    /* ---- riset web ---- */
    if (name === "web_search") {
      const q = String(input.query || "").trim();
      if (!q) return { error: "query kosong." };
      const limit = Math.min(Math.max(Number(input.max_results) || 6, 1), 10);
      let data;
      try {
        data = await aiGet(`/api/ai/web-search?q=${encodeURIComponent(q)}&limit=${limit}`, signal);
      } catch (e) {
        if (e?.name === "AbortError") throw e;
        if (e?.status === 404) return { error: "Fitur web search belum aktif di server. Lanjutkan dengan search_tracks / pengetahuanmu sendiri." };
        throw e;
      }
      const results = (data?.results || []).slice(0, limit).map((r) => ({
        title: clip(r.title, 160),
        url: r.url,
        snippet: clip(r.snippet || r.content || "", 320),
      }));
      return { query: q, count: results.length, results };
    }

    if (name === "read_webpage") {
      const url = String(input.url || "").trim();
      if (!/^https?:\/\//i.test(url)) return { error: "url harus diawali http:// atau https://" };
      let data;
      try {
        data = await aiGet(`/api/ai/read-page?url=${encodeURIComponent(url)}`, signal);
      } catch (e) {
        if (e?.name === "AbortError") throw e;
        if (e?.status === 404) return { error: "Fitur baca halaman belum aktif di server." };
        throw e;
      }
      const text = clip(data?.text || "", WEB_TEXT_MAX);
      if (!text) return { error: "Halaman kosong atau tidak bisa dibaca." };
      return { url, title: data?.title || hostOf(url), chars: text.length, text };
    }

    /* ---- katalog lagu ---- */
    if (name === "find_songs") {
      const raw = Array.isArray(input.queries) ? input.queries : [];
      const queries = raw
        .map((q) => (typeof q === "string" ? q : [q?.artist, q?.title].filter(Boolean).join(" ")))
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, MAX_FIND_QUERIES);
      if (!queries.length) return { error: 'queries kosong. Isi dengan daftar "Artis - Judul".' };

      const rows = new Array(queries.length).fill(null);
      const liveItems = () => rows.filter(Boolean).map((r) => ({
        text: r.hit ? `${r.hit.track.title} — ${artistName(r.hit.track)}` : r.query,
        ok: !!r.hit,
      }));

      await runPool(queries, FIND_CONCURRENCY, async (q, i) => {
        let hit = null;
        try { hit = pickBest(q, await searchWithRetry(ctx.search, q, signal)); } catch (e) { if (e?.name === "AbortError") throw e; }
        rows[i] = { query: q, hit };
        if (hit) trackCache.set(hit.track.id, hit.track);
        emit({ type: "tool_progress", id: callId, items: liveItems(), summary: tr(lang, `${rows.filter(Boolean).length}/${queries.length} dicek`, `${rows.filter(Boolean).length}/${queries.length} checked`) });
      }, signal);

      const seen = new Set();
      const songs = rows.map((r) => {
        if (!r.hit) return { query: r.query, found: false };
        const id = r.hit.track.id;
        if (seen.has(id)) return { query: r.query, found: false, duplicate_of: id };
        seen.add(id);
        return { query: r.query, found: true, track_id: id, title: r.hit.track.title, artist: artistName(r.hit.track), confidence: Math.round(r.hit.score * 100) / 100 };
      });
      return { matched: songs.filter((s) => s.found).length, total: songs.length, songs };
    }

    if (name === "search_tracks") {
      const q = String(input.query || "").trim();
      if (!q) return { error: "query kosong. Isi dengan nama lagu atau artis." };
      const results = await searchWithRetry(ctx.search, q, signal);
      const mapped = (results || []).slice(0, 10).map((r) => {
        const track = fromSearchRow(r);
        if (!track) return null;
        trackCache.set(track.id, track);
        return { track_id: track.id, title: track.title, artist: artistName(track) || null };
      }).filter(Boolean);
      return { tracks: mapped };
    }

    /* ---- playlist ---- */
    if (name === "create_playlist_with_tracks") {
      const ids = input.track_ids || [];
      if (!ids.length) return { error: "track_ids kosong. Panggil find_songs dulu untuk mendapatkan track_id." };
      const playlistId = await ctx.createPlaylist(input.name, input.description || "");
      if (!playlistId) return { error: "Gagal membuat playlist. Pastikan pengguna sudah login." };
      const r = await bulkAddToPlaylist(playlistId, ids, ctx, env);
      return {
        playlist_id: playlistId,
        tracks_added: r.added,
        ...(r.failed.length ? { failed_track_ids: r.failed } : {}),
        ...(r.unknown.length ? { unknown_track_ids: r.unknown } : {}),
      };
    }

    if (name === "add_to_existing_playlist") {
      const r = await bulkAddToPlaylist(input.playlist_id, input.track_ids || [], ctx, env);
      return {
        tracks_added: r.added,
        ...(r.failed.length ? { failed_track_ids: r.failed } : {}),
        ...(r.unknown.length ? { unknown_track_ids: r.unknown } : {}),
      };
    }

    if (name === "play_track") {
      const track = await resolveTrack(input.track_id, trackCache, ctx, input);
      if (!track) return { error: "track_id tidak dikenali. Panggil find_songs / search_tracks dulu." };
      ctx.playSingle(track);
      return { ok: true, now_playing: track.title };
    }

    if (name === "list_playlists") {
      const playlists = await loadPlaylists(ctx);
      return {
        playlists: playlists.map((p) => ({
          id: p.id,
          name: p.name,
          song_count: p.songs?.length ?? p.song_count ?? 0,
        })),
      };
    }

    if (name === "delete_playlist") {
      const playlists = await loadPlaylists(ctx);
      const exists = playlists.some((p) => String(p.id) === String(input.playlist_id));
      if (!exists) return { error: "playlist_id tidak dikenali. Panggil list_playlists dulu." };
      await ctx.deletePlaylist(input.playlist_id);
      return { ok: true };
    }

    if (name === "rename_playlist") {
      const patch = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.description !== undefined) patch.description = input.description;
      if (input.is_public !== undefined) patch.isPublic = input.is_public;
      if (!Object.keys(patch).length) return { error: "Tidak ada perubahan yang dikirim." };
      try {
        await Api.updatePlaylist(input.playlist_id, patch);
        ctx.refreshPlaylists?.();
        return { ok: true };
      } catch (e) {
        return { error: e?.message || "Gagal mengubah playlist." };
      }
    }

    if (name === "remove_track_from_playlist") {
      // Panggil API langsung: state playlist bisa belum memuat daftar lagu, dan
      // ctx.removeFromPlaylist mengasumsikan `songs` sudah ada.
      const known = trackCache.get(input.track_id);
      const videoId = known?.videoId || known?.id || input.track_id;
      try {
        await Api.removeSong(input.playlist_id, videoId);
        ctx.refreshPlaylists?.();
        return { ok: true, removed: known?.title || null };
      } catch (e) {
        return { error: e?.message || "Gagal menghapus lagu dari playlist." };
      }
    }

    if (name === "like_track") {
      const track = await resolveTrack(input.track_id, trackCache, ctx, input);
      if (!track) return { error: "track_id tidak dikenali." };
      if (ctx.liked?.has(String(track.videoId || track.id))) return { ok: true, already_liked: true };
      await ctx.toggleLike(track);
      return { ok: true, title: track.title };
    }

    if (name === "unlike_track") {
      const track = await resolveTrack(input.track_id, trackCache, ctx, input);
      if (!track) return { error: "track_id tidak dikenali." };
      if (!ctx.liked?.has(String(track.videoId || track.id))) return { ok: true, already_not_liked: true };
      await ctx.toggleLike(track);
      return { ok: true, title: track.title };
    }

    if (name === "list_liked_tracks") {
      const rows = await Api.likes();
      const mapped = (rows || []).slice(0, 50).map((r) => {
        const track = toTrack(r);
        if (track) trackCache.set(track.id, track);
        return { track_id: track?.id, title: r.title, artist: artistName(track) || null };
      });
      return { tracks: mapped };
    }

    if (name === "get_recently_played") {
      const limit = Math.min(Number(input.limit) || 20, 100);
      const rows = await Api.history(limit);
      const mapped = (rows || []).map((r) => {
        const track = toTrack(r);
        if (track) trackCache.set(track.id, track);
        return { track_id: track?.id, title: r.title, artist: artistName(track) || null, played_at: r.played_at };
      });
      return { history: mapped };
    }

    if (name === "get_similar_tracks") {
      const seed = await resolveTrack(input.track_id, trackCache, ctx, input);
      if (!seed) return { error: "track_id tidak dikenali. Panggil find_songs / search_tracks dulu." };
      const res = await Api.similar({ trackId: seed.videoId || seed.id });
      const mapped = (res?.items || []).slice(0, 10).map((r) => {
        const track = toTrack(r);
        if (track) trackCache.set(track.id, track);
        return { track_id: track?.id, title: r.title, artist: artistName(track) || null };
      });
      return { seed_track: seed.title, tracks: mapped };
    }

    if (name === "get_lyrics") {
      const res = await Api.lyrics({ title: input.title, artist: input.artist });
      if (!res || (!res.plain && !res.synced && !res.wordSynced)) {
        return { error: "Lirik tidak ditemukan untuk lagu ini." };
      }
      return { lyrics: res.plain || null, has_synced_lyrics: !!(res.synced || res.wordSynced) };
    }

    if (name === "play_playlist") {
      const detail = await Api.playlist(input.playlist_id);
      const tracks = (detail?.songs || []).map(toTrack).filter(Boolean);
      if (!tracks.length) return { error: "Playlist kosong atau tidak ditemukan." };
      tracks.forEach((tr_) => trackCache.set(tr_.id, tr_));
      ctx.playList(tracks, 0, "ai-assistant");
      return { ok: true, playlist_name: detail?.name, track_count: tracks.length };
    }

    if (name === "get_playlist_tracks") {
      const detail = await Api.playlist(input.playlist_id);
      if (!detail) return { error: "Playlist tidak ditemukan." };
      const tracks = (detail?.songs || []).map(toTrack).filter(Boolean);
      tracks.forEach((tr_) => trackCache.set(tr_.id, tr_));
      const mapped = tracks.map((tr_) => ({ track_id: tr_.id, title: tr_.title, artist: artistName(tr_) || null }));
      return { playlist_id: input.playlist_id, playlist_name: detail?.name, track_count: mapped.length, tracks: mapped };
    }

    if (name === "search_albums") {
      const results = await Api.albumSearch(input.query);
      const mapped = (results || []).slice(0, 10).map((a) => ({
        album_id: a.id,
        title: a.title,
        artist: (typeof a.artist === "string" ? a.artist : a.artist?.name) || null,
      }));
      return { albums: mapped };
    }

    if (name === "play_album") {
      const detail = await Api.album(input.album_id);
      const tracks = (detail?.tracks || []).map(toTrack).filter(Boolean);
      if (!tracks.length) return { error: "Album kosong atau tidak ditemukan." };
      tracks.forEach((tr_) => trackCache.set(tr_.id, tr_));
      ctx.playList(tracks, 0, "ai-assistant");
      return { ok: true, album_title: detail?.title, track_count: tracks.length };
    }

    if (name === "get_queue") {
      const mapped = (ctx.upNext || []).map((t, idx) => ({ queue_index: idx, track_id: t.id, title: t.title, artist: artistName(t) || null }));
      return { queue_length: mapped.length, queue: mapped };
    }

    if (name === "add_to_queue") {
      const track = await resolveTrack(input.track_id, trackCache, ctx, input);
      if (!track) return { error: "track_id tidak dikenali. Panggil find_songs / search_tracks dulu." };
      if (input.position === "next") ctx.playNextInQueue(track);
      else ctx.addToQueueEnd(track);
      return { ok: true, added: track.title, position: input.position === "next" ? "next" : "end" };
    }

    if (name === "remove_from_queue") {
      const idx = Number(input.queue_index);
      if (!Number.isInteger(idx) || idx < 0) return { error: "queue_index tidak valid." };
      const upNext = ctx.upNext || [];
      if (idx >= upNext.length) return { error: "queue_index di luar jangkauan. Panggil get_queue dulu." };
      const removed = upNext[idx];
      ctx.removeFromQueue(idx);
      return { ok: true, removed: removed?.title || null };
    }

    /* ---- rencana (hanya tampilan; tidak menyentuh data apa pun) ---- */
    if (name === "update_plan") {
      const steps = (Array.isArray(input.steps) ? input.steps : [])
        .map((s) => ({
          text: clip(typeof s === "string" ? s : (s?.text || s?.title || ""), 140),
          status: ["done", "in_progress", "pending"].includes(s?.status) ? s.status : "pending",
        }))
        .filter((s) => s.text)
        .slice(0, 10);
      emit({ type: "plan", steps });
      return { ok: true };
    }

    return { error: `Tool tidak dikenal: ${name}` };
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    return { error: err?.message || "Tool gagal dijalankan." };
  }
}

async function runPool(items, limit, worker, signal) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      throwIfAborted(signal);
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(runners);
}

/* ---------------------------- label untuk UI ---------------------------- */

function describeStart(name, input, lang) {
  const L = (id, en) => tr(lang, id, en);
  const q = input?.query ? String(input.query) : "";
  switch (name) {
    case "web_search": return { label: L("Mencari di web", "Searching the web"), detail: q };
    case "read_webpage": return { label: L("Membaca halaman", "Reading page"), detail: hostOf(input?.url) };
    case "find_songs": {
      const n = Array.isArray(input?.queries) ? input.queries.length : 0;
      return { label: L("Mencocokkan lagu di katalog", "Matching songs in the catalog"), detail: n ? L(`${n} lagu`, `${n} songs`) : "" };
    }
    case "search_tracks": return { label: L("Mencari lagu", "Searching songs"), detail: q };
    case "search_albums": return { label: L("Mencari album", "Searching albums"), detail: q };
    case "get_similar_tracks": return { label: L("Mencari lagu yang mirip", "Finding similar songs"), detail: "" };
    case "get_lyrics": return { label: L("Mengambil lirik", "Fetching lyrics"), detail: [input?.artist, input?.title].filter(Boolean).join(" — ") };
    case "create_playlist_with_tracks": return { label: L("Membuat playlist", "Creating playlist"), detail: input?.name || "" };
    case "add_to_existing_playlist": return { label: L("Menambahkan ke playlist", "Adding to playlist"), detail: "" };
    case "remove_track_from_playlist": return { label: L("Menghapus lagu dari playlist", "Removing song from playlist"), detail: "" };
    case "delete_playlist": return { label: L("Menghapus playlist", "Deleting playlist"), detail: "" };
    case "rename_playlist": return { label: L("Mengubah playlist", "Updating playlist"), detail: input?.name || "" };
    case "list_playlists": return { label: L("Melihat playlist kamu", "Checking your playlists"), detail: "" };
    case "get_playlist_tracks": return { label: L("Membuka isi playlist", "Opening playlist"), detail: "" };
    case "play_playlist": return { label: L("Memutar playlist", "Playing playlist"), detail: "" };
    case "play_album": return { label: L("Memutar album", "Playing album"), detail: "" };
    case "play_track": return { label: L("Memutar lagu", "Playing song"), detail: "" };
    case "like_track": return { label: L("Menyukai lagu", "Liking song"), detail: "" };
    case "unlike_track": return { label: L("Batal menyukai lagu", "Unliking song"), detail: "" };
    case "list_liked_tracks": return { label: L("Melihat lagu yang kamu suka", "Checking your liked songs"), detail: "" };
    case "get_recently_played": return { label: L("Melihat riwayat putar", "Checking listening history"), detail: "" };
    case "get_queue": return { label: L("Melihat antrean", "Checking the queue"), detail: "" };
    case "add_to_queue": return { label: L("Menambah ke antrean", "Adding to queue"), detail: "" };
    case "remove_from_queue": return { label: L("Menghapus dari antrean", "Removing from queue"), detail: "" };
    default: return { label: name || L("Menjalankan tool", "Running tool"), detail: "" };
  }
}

function describeEnd(name, input, result, lang) {
  const L = (id, en) => tr(lang, id, en);
  if (result?.error) return { status: "error", summary: clip(result.error, 140) };
  switch (name) {
    case "web_search": {
      const rs = result.results || [];
      return {
        status: "ok",
        summary: L(`${rs.length} hasil ditemukan`, `${rs.length} results`),
        items: rs.slice(0, 3).map((r) => ({ text: r.title, sub: hostOf(r.url) })),
      };
    }
    case "read_webpage":
      return { status: "ok", summary: clip(result.title || hostOf(result.url), 90) };
    case "find_songs":
      return {
        status: "ok",
        summary: L(`${result.matched} dari ${result.total} lagu ketemu`, `${result.matched} of ${result.total} songs found`),
        items: (result.songs || []).map((s) => ({
          text: s.found ? `${s.title} — ${s.artist}` : s.duplicate_of ? `${s.query} ${L("(duplikat)", "(duplicate)")}` : s.query,
          ok: !!s.found,
        })),
      };
    case "search_tracks":
      return { status: "ok", summary: L(`${(result.tracks || []).length} lagu ditemukan`, `${(result.tracks || []).length} songs found`) };
    case "search_albums":
      return { status: "ok", summary: L(`${(result.albums || []).length} album ditemukan`, `${(result.albums || []).length} albums found`) };
    case "create_playlist_with_tracks":
    case "add_to_existing_playlist":
      return { status: "ok", summary: L(`${result.tracks_added} lagu ditambahkan`, `${result.tracks_added} songs added`) };
    case "play_playlist":
    case "play_album":
      return { status: "ok", summary: L(`${result.track_count} lagu diputar`, `${result.track_count} songs queued`) };
    case "play_track":
      return { status: "ok", summary: clip(result.now_playing, 80) };
    case "list_playlists":
      return { status: "ok", summary: L(`${(result.playlists || []).length} playlist`, `${(result.playlists || []).length} playlists`) };
    default:
      return { status: "ok", summary: "" };
  }
}

/* ---------------------------- riwayat ---------------------------- */

/** Pangkas riwayat lama: hanya KEEP_TURNS giliran terakhir, hasil tool lama dipersingkat. */
export function compactHistory(history) {
  if (!history?.length) return [];
  const starts = [];
  history.forEach((m, i) => { if (m.role === "user") starts.push(i); });
  const from = starts.length > KEEP_TURNS ? starts[starts.length - KEEP_TURNS] : 0;
  return history.slice(from).map((m) =>
    m.role === "tool" && typeof m.content === "string" && m.content.length > OLD_TOOL_RESULT_MAX
      ? { ...m, content: `${m.content.slice(0, OLD_TOOL_RESULT_MAX)}…[dipangkas]` }
      : m
  );
}

/* ---------------------------- error & retry ---------------------------- */

/** Error dengan konteks lengkap + riwayat parsial supaya UI bisa "Coba lagi" tanpa mengulang riset. */
export class AiError extends Error {
  constructor(message, { status = 0, round = 0, detail = "", hint = "", history = null } = {}) {
    super(message);
    this.name = "AiError";
    this.status = status;
    this.round = round;
    this.detail = detail;
    this.hint = hint;
    this.history = history;
  }
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);
const MAX_RETRIES = 2;
const SLIM_TOOL_RESULT_MAX = 1200;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(abortError()); }, { once: true });
  });
}

function hintFor(status, serverMsg, lang) {
  const L = (id, en) => tr(lang, id, en);
  const m = String(serverMsg || "");
  if (status === 401 || status === 403) return L("Sesi login habis atau tidak punya akses. Coba login ulang.", "Your session expired or access is denied. Try logging in again.");
  if (status === 429) return L("Terlalu banyak permintaan (rate limit). Tunggu sebentar lalu coba lagi.", "Rate limited. Wait a moment and retry.");
  if (status === 504 || status === 502 || status === 503 || status === 408) return L("Server atau proxy timeout / sibuk. Kalau sering terjadi, naikkan timeout proxy dan timeout ke model di backend.", "Server or proxy timed out. If this keeps happening, raise the proxy and upstream model timeouts on the backend.");
  if (status === 413 || /context|too long|maximum|token/i.test(m)) return L("Konteks terlalu panjang untuk model. Coba obrolan baru.", "The context is too long for the model. Start a new chat.");
  if (/reasoning/i.test(m)) return L("Provider model mengeluhkan reasoning_content. Cek format pesan di backend.", "The model provider complains about reasoning_content. Check the message format on the backend.");
  if (status === 0) return L("Tidak bisa menjangkau server. Cek koneksi atau CORS.", "Can't reach the server. Check your connection or CORS.");
  return "";
}

function errorText(data, res) {
  const raw = data?.error?.message || data?.error || data?.message;
  if (raw) return typeof raw === "string" ? raw : JSON.stringify(raw);
  return res ? `${res.status} ${res.statusText}`.trim() : "";
}

const stripHidden = ({ __reasoning, ...m }) => m; // eslint-disable-line no-unused-vars

/** Bentuk payload messages: sembunyikan field internal, opsional sertakan reasoning_content & pangkas hasil tool. */
function buildMessages(messages, { withReasoning, slim }) {
  return messages.map((m) => {
    let out = m;
    if (slim && m.role === "tool" && typeof m.content === "string" && m.content.length > SLIM_TOOL_RESULT_MAX) {
      out = { ...m, content: `${m.content.slice(0, SLIM_TOOL_RESULT_MAX)}…[dipangkas]` };
    }
    if (withReasoning && out.role === "assistant" && out.__reasoning) out = { ...out, reasoning_content: out.__reasoning };
    return stripHidden(out);
  });
}

/* ---------------------------- satu giliran ---------------------------- */

/**
 * @param {string|null} userText  teks user; null = LANJUTKAN giliran yang tadi gagal (history sudah memuatnya)
 * @param {Array}  history   riwayat pesan format OpenAI
 * @param {object} ctx       jembatan ke player/playlist (lihat AiAssistant.jsx)
 * @param {object} opts      { signal, lang, onEvent }
 *   onEvent menerima: round | thought | tool_start | tool_progress | tool_end | plan
 * Melempar AiError (dengan .history parsial) kalau gagal.
 */
export async function runAiAssistantTurn(userText, history, ctx, opts = {}) {
  const { signal, lang = "id", onEvent } = opts;
  const emit = (ev) => { try { onEvent?.(ev); } catch { /* UI tidak boleh merusak loop */ } };
  const env = { trackCache: SHARED_TRACK_CACHE, signal, lang, emit };
  const L = (id, en) => tr(lang, id, en);

  let messages = userText == null
    ? [...history]
    : [...compactHistory(history), { role: "user", content: userText }];

  // keadaan adaptif: diaktifkan hanya kalau backend/provider menolak format default
  const mode = { withReasoning: false, slim: false };
  let nudges = 0;
  const executed = new Set();   // tool yang benar-benar dijalankan di giliran ini
  let claimNudges = 0;          // berapa kali jawaban "janji tanpa aksi" ditolak

  const fail = (message, extra) => {
    const err = new AiError(message, { ...extra, history: messages.map(stripHidden) });
    // eslint-disable-next-line no-console
    console.error("[AI assistant]", { message, status: err.status, round: err.round, detail: err.detail });
    return err;
  };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    throwIfAborted(signal);
    emit({ type: "round", round });

    /* ---- panggil model (dengan retry + perbaikan adaptif) ---- */
    let data = null;
    let attempt = 0;
    for (;;) {
      throwIfAborted(signal);
      let res = null;
      let body = null;
      let netErr = null;
      try {
        res = await fetch(AI_ENDPOINT, {
          method: "POST",
          credentials: "include",
          signal,
          headers: {
            "content-type": "application/json",
            ...(getAuthToken() ? { Authorization: `Bearer ${getAuthToken()}` } : {}),
          },
          body: JSON.stringify({
            messages: buildMessages(messages, mode),
            client: { v: 2, lang, round, max_rounds: MAX_ROUNDS },
            force_final: round === MAX_ROUNDS - 1,
          }),
        });
        try { body = await res.json(); } catch { body = null; }
      } catch (e) {
        if (e?.name === "AbortError") throw e;
        netErr = e;
      }

      if (!netErr && res.ok) { data = body; break; }

      const status = netErr ? 0 : res.status;
      const serverMsg = netErr ? (netErr.message || "network error") : errorText(body, res);

      // Perbaikan adaptif untuk penolakan format (sekali saja per jenis)
      if ((status === 400 || status === 422) && /reasoning/i.test(serverMsg) && !mode.withReasoning) {
        mode.withReasoning = true;
        emit({ type: "thought", text: L("Provider minta reasoning disertakan, mencoba lagi dengan format itu…", "The provider needs reasoning included, retrying with that format…") });
        continue;
      }
      if ((status === 400 || status === 413 || status === 422) && !mode.slim) {
        mode.slim = true;
        emit({ type: "thought", text: L("Permintaan ditolak, mencoba lagi dengan hasil tool yang dipersingkat…", "Request rejected, retrying with shortened tool results…") });
        continue;
      }
      // Gangguan sementara -> coba lagi dengan jeda
      if (attempt < MAX_RETRIES && (netErr || RETRYABLE.has(status))) {
        attempt += 1;
        const retryAfter = Number(res?.headers?.get?.("retry-after"));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : attempt * 1500;
        emit({ type: "thought", text: L(`Server sedang bermasalah${status ? ` (HTTP ${status})` : ""}, mencoba lagi (${attempt}/${MAX_RETRIES})…`, `Server hiccup${status ? ` (HTTP ${status})` : ""}, retrying (${attempt}/${MAX_RETRIES})…`) });
        await sleep(wait, signal);
        continue;
      }

      throw fail(serverMsg || L("Permintaan ke AI gagal.", "The AI request failed."), {
        status, round, detail: clip(serverMsg, 300), hint: hintFor(status, serverMsg, lang),
      });
    }

    /* ---- baca balasan ---- */
    const choice = data?.choices?.[0];
    if (!choice) {
      throw fail(L("Respons AI tidak berformat OpenAI (tidak ada choices).", "The AI response has no choices."), {
        round, detail: clip(JSON.stringify(data), 300),
        hint: L("Pastikan /api/ai-chat mengembalikan respons mentah provider ({ choices: [{ message }] }).", "Make sure /api/ai-chat returns the raw provider response ({ choices: [{ message }] })."),
      });
    }

    const message = choice.message || {};
    const { reasoning_content: reasoningA, reasoning: reasoningB, ...rest } = message;
    const reasoning = String(reasoningA || reasoningB || data?.reasoning || "").trim();
    const content = String(rest.content || "").trim();
    const toolCalls = rest.tool_calls || [];
    const truncated = choice.finish_reason === "length";

    if (reasoning) emit({ type: "thought", text: reasoning });

    /* ---- tanpa tool call = jawaban akhir (atau kosong/terpotong) ---- */
    if (!toolCalls.length) {
      if (!content) {
        if (truncated) {
          throw fail(L("Balasan AI terpotong sebelum selesai.", "The AI reply was cut off."), {
            round, hint: L("max_tokens di backend terlalu kecil (model 'berpikir' menghabiskannya). Naikkan ke 4000+.", "max_tokens on the backend is too small (the model spent it thinking). Raise it to 4000+."),
          });
        }
        if (nudges < 1) {
          nudges += 1;
          messages.push({ role: "user", content: L("Lanjutkan dan berikan jawaban akhirmu.", "Please continue and give your final answer.") });
          continue;
        }
        throw fail(L("AI mengembalikan balasan kosong.", "The AI returned an empty reply."), {
          round, hint: L("Cek model/prompt di backend, atau coba lagi.", "Check the model/prompt on the backend, or retry."),
        });
      }
      // Jawaban berisi klaim aksi (memutar/membuat/menambah/...) padahal tidak ada tool
      // yang benar-benar jalan di giliran ini -> tolak sekali, lalu paksa model eksekusi.
      const missing = unexecutedClaims(content, executed);
      if (missing.length && claimNudges < 1) {
        claimNudges += 1;
        emit({ type: "thought", text: L("Sepertinya belum benar-benar dijalankan — aku eksekusi sekarang…", "That wasn't actually executed yet — doing it now…") });
        messages.push({ ...rest, ...(reasoning ? { __reasoning: reasoning } : {}) });
        messages.push({ role: "user", content: claimNudge(lang) });
        continue;
      }
      messages.push({ ...rest, ...(reasoning ? { __reasoning: reasoning } : {}) });
      return { text: content, history: messages.map(stripHidden) };
    }

    /* ---- ada tool call ---- */
    const calls = toolCalls.map((call) => {
      let input = {};
      let parsed = true;
      try { input = JSON.parse(call.function?.arguments || "{}"); } catch { input = {}; parsed = false; }
      return { id: call.id, name: call.function?.name, input, parsed };
    });

    if (truncated && calls.some((c) => !c.parsed)) {
      throw fail(L("Argumen tool dari AI terpotong.", "The AI's tool arguments were cut off."), {
        round, hint: L("max_tokens di backend terlalu kecil. Naikkan ke 4000+.", "max_tokens on the backend is too small. Raise it to 4000+."),
      });
    }

    messages.push({ ...rest, ...(reasoning ? { __reasoning: reasoning } : {}) });

    // Teks yang menyertai tool_calls = "pikiran" model sebelum bertindak.
    if (content && content !== reasoning) emit({ type: "thought", text: content });

    for (const c of calls) {
      if (c.name === "update_plan") continue;
      emit({ type: "tool_start", id: c.id, name: c.name, ...describeStart(c.name, c.input, lang) });
    }

    const runOne = async (c) => {
      const result = await executeTool(c.name, c.input, ctx, env, c.id);
      if (c.name !== "update_plan") emit({ type: "tool_end", id: c.id, ...describeEnd(c.name, c.input, result, lang) });
      return result;
    };

    let results;
    try {
      if (calls.every((c) => READ_ONLY_TOOLS.has(c.name) || c.name === "update_plan")) {
        results = await Promise.all(calls.map(runOne));
      } else {
        results = [];
        for (const c of calls) results.push(await runOne(c));
      }
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      // jangan biarkan satu tool yang meledak mematikan seluruh giliran
      results = calls.map(() => ({ error: e?.message || "Tool gagal." }));
    }

    calls.forEach((c, i) => {
      // catat tool yang benar-benar dijalankan supaya klaim aksi palsu bisa dideteksi
      executed.add(c.name);
      messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(results[i]) });
    });
  }

  return {
    text: L("Maaf, prosesnya kelamaan dan dihentikan. Coba minta lagi dengan lebih spesifik ya.", "Sorry, that took too long and was stopped. Try again with a more specific request."),
    history: messages.map(stripHidden),
  };
}
