/**
 * Snapshot statis untuk rak Home & Kategori.
 * Hasil pertama yang berhasil diambil disimpan di localStorage dan dipakai terus,
 * jadi lagunya tidak berganti-ganti dan halaman langsung tampil tanpa skeleton.
 *
 * - Mau memaksa semua rak diambil ulang: naikkan STATIC_VERSION.
 * - Mau snapshot kedaluwarsa lebih cepat/lambat: ubah STATIC_TTL_MS.
 */
const PREFIX = "cosmicx:static:";
export const STATIC_VERSION = 1;
export const STATIC_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 hari

const keyOf = (key) => `${PREFIX}${STATIC_VERSION}:${key}`;
const hasStorage = () => { try { return typeof localStorage !== "undefined"; } catch { return false; } };

export function readStatic(key) {
  if (!hasStorage()) return null;
  try {
    const raw = localStorage.getItem(keyOf(key));
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (!t || Date.now() - t > STATIC_TTL_MS) { localStorage.removeItem(keyOf(key)); return null; }
    return v ?? null;
  } catch { return null; }
}

function evict(count = 8) {
  try {
    const current = `${PREFIX}${STATIC_VERSION}:`;
    const rows = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      if (!k.startsWith(current)) { rows.push([k, 0]); continue; } // versi lama dibuang dulu
      let t = 0;
      try { t = JSON.parse(localStorage.getItem(k) || "{}").t || 0; } catch { /* rusak: buang */ }
      rows.push([k, t]);
    }
    rows.sort((a, b) => a[1] - b[1]).slice(0, count).forEach(([k]) => localStorage.removeItem(k));
  } catch { /* abaikan */ }
}

export function writeStatic(key, value) {
  if (!hasStorage()) return;
  const payload = JSON.stringify({ t: Date.now(), v: value });
  try { localStorage.setItem(keyOf(key), payload); }
  catch {
    evict();
    try { localStorage.setItem(keyOf(key), payload); } catch { /* penuh: lewati */ }
  }
}
