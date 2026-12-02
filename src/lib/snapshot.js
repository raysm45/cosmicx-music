/**
 * Adapter untuk respons endpoint snapshot (/api/home, /api/browse/*, /api/feeds/*).
 *
 * Backend mengirim `shelves:[{id,title,type,items,nextCursor,status}]`. Frontend lama memakai
 * data per-rak berbasis seed, jadi modul ini:
 *   - mencari rak berdasarkan id (alias) lalu cadangan berdasarkan `type`,
 *   - memberi `type` pada item yang tidak membawanya (item snapshot tidak punya field `type`),
 *   - menyimpan hasil di memori sebentar supaya pindah halaman tidak memicu request ulang
 *     (cache HTTP/CDN tetap jalan di bawahnya; TTL server 1–12 jam).
 */

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

export const shelvesOf = (res) => (Array.isArray(res?.shelves) ? res.shelves.filter((s) => s && Array.isArray(s.items)) : []);

/** Tebak jenis item bila tidak ada field `type`. */
export function inferType(it, fallback) {
  if (!it) return fallback || null;
  if (it.type && ["track", "album", "artist", "playlist", "video"].includes(it.type)) return it.type;
  if (it.name && !it.title) return "artist";
  if (it.thumbnail && !it.cover && it.videoId) return "video";
  if (it.videoId || it.duration > 0) return "track";
  if (it.owner !== undefined) return "playlist";
  if (it.title) return "album";
  return fallback || null;
}

export function tagItems(items, hint) {
  const base = ["track", "album", "artist", "playlist", "video"].includes(hint) ? hint : null;
  return (items || []).map((it) => (it && !it.type ? { ...it, type: inferType(it, base) } : it));
}

const TYPE_ALIASES = { tracks: "track", songs: "track", song: "track", albums: "album", artists: "artist", playlists: "playlist", videos: "video" };
const typeOfShelf = (sh) => TYPE_ALIASES[sh?.type] || sh?.type || null;

/**
 * Cari satu rak.
 *  - aliases: potongan id yang dianggap cocok (mis. ["chill","mellow"])
 *  - type: cadangan; ambil rak ke-`nth` dengan type itu yang belum dipakai (`used` = Set id)
 */
export function pickShelf(res, { aliases = [], type, nth = 0, used } = {}) {
  const shelves = shelvesOf(res);
  const free = (sh) => !used || !used.has(sh);
  const keys = aliases.map(norm).filter(Boolean);
  // Jika type diberikan, alias hanya dicocokkan pada rak bertype itu (mis. "trending" tidak boleh mengambil rak artis).
  const fits = (sh) => free(sh) && (!type || !typeOfShelf(sh) || typeOfShelf(sh) === type);
  let hit = keys.length ? shelves.find((sh) => fits(sh) && keys.some((k) => norm(sh.id).includes(k) || norm(sh.title).includes(k))) : null;
  if (!hit && type) {
    const same = shelves.filter((sh) => free(sh) && typeOfShelf(sh) === type);
    hit = same[nth] || null;
  }
  if (hit && used) used.add(hit);
  return hit;
}

export const shelfItems = (sh, hintType) => (sh ? tagItems(sh.items, hintType || typeOfShelf(sh)) : []);

/** Gambar hero dari respons kategori (bentuk `hero` tidak dipatok: string atau objek). */
export function heroImage(res) {
  const h = res?.hero;
  if (!h) return null;
  if (typeof h === "string") return h;
  return h.image || h.cover || h.url || h.src || h.thumbnail || null;
}

/* ------------------------- cache memori ------------------------- */
const MEM = new Map(); // key -> { t, v }
const inflight = new Map(); // key -> Promise

/** Ambil lewat `loader()` dengan cache memori `ttlMs` + single-flight. Gagal tidak di-cache. */
export function memo(key, loader, ttlMs = 5 * 60 * 1000) {
  const hit = MEM.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return Promise.resolve(hit.v);
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve()
    .then(loader)
    .then((v) => { if (v) MEM.set(key, { t: Date.now(), v }); return v; })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export const peek = (key, ttlMs = 5 * 60 * 1000) => {
  const hit = MEM.get(key);
  return hit && Date.now() - hit.t < ttlMs ? hit.v : null;
};
