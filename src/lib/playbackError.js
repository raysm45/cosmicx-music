/* ──────────────────────────────────────────────────────────────
   Error pemutaran: klasifikasi, pesan yang bisa dibaca user, dan payload laporan ke dev.

   Bentuk objek error (disimpan di state `playbackError` pada PlayerProvider):
   {
     id        : id lagu yang gagal
     kind      : offline | auth | notfound | ratelimit | server | network | timeout | decode | unsupported | empty | unknown
     stage     : resolve (cari sumber audio) | media (elemen <audio>) | play (play() ditolak) | stall (macet buffering)
     code      : kode singkat untuk laporan, mis. "resolve:server:502" / "media:decode:3"
     httpStatus, mediaCode, message, attempts, at
   }
   ────────────────────────────────────────────────────────────── */

export const MEDIA_ERR_NAME = { 1: "ABORTED", 2: "NETWORK", 3: "DECODE", 4: "SRC_NOT_SUPPORTED" };

const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

function kindFrom({ stage, httpStatus, mediaCode, message, name }) {
  if (isOffline()) return "offline";
  if (httpStatus === 401 || httpStatus === 403) return "auth";
  if (httpStatus === 404 || httpStatus === 410) return "notfound";
  if (httpStatus === 429) return "ratelimit";
  if (httpStatus >= 500) return "server";
  if (stage === "stall") return "timeout";
  if (stage === "media") {
    if (mediaCode === 2) return "network";
    if (mediaCode === 3) return "decode";
    if (mediaCode === 4) return "unsupported";
  }
  if (stage === "play" && name === "NotSupportedError") return "unsupported";
  if (stage === "resolve") {
    if (/videoId kosong|tidak ditemukan|not found/i.test(message || "")) return "notfound";
    if (/tiket stream kosong|empty/i.test(message || "")) return "empty";
    if (name === "TypeError" || /failed to fetch|networkerror|load failed/i.test(message || "")) return "network";
    if (!httpStatus && !message) return "notfound";
  }
  return "unknown";
}

/** Bangun objek error dari info mentah. */
export function buildPlaybackError({ track, stage, httpStatus = 0, mediaCode = 0, message = "", name = "", attempts = 0 }) {
  const kind = kindFrom({ stage, httpStatus, mediaCode, message, name });
  const tail = httpStatus ? `:${httpStatus}` : mediaCode ? `:${mediaCode}` : "";
  return {
    id: track?.id ?? null,
    kind,
    stage,
    code: `${stage}:${kind}${tail}`,
    httpStatus: httpStatus || 0,
    mediaCode: mediaCode || 0,
    message: String(message || "").slice(0, 300),
    attempts,
    at: Date.now(),
  };
}

const COPY = {
  offline:     { id: ["Kamu sedang offline", "Sambungkan internet, lalu coba lagi."], en: ["You\u2019re offline", "Reconnect to the internet and try again."] },
  auth:        { id: ["Akses audio ditolak", "Sesi login mungkin habis. Login ulang lalu coba lagi."], en: ["Audio access denied", "Your session may have expired. Sign in again and retry."] },
  notfound:    { id: ["Lagu ini tidak ditemukan di sumber audio", "Sumber audio belum punya versi lagu ini. Coba lagu lain, atau laporkan ke dev."], en: ["This song wasn\u2019t found at the audio source", "The source has no version of this song. Try another one, or report it to the dev."] },
  ratelimit:   { id: ["Terlalu banyak permintaan", "Tunggu beberapa detik, lalu coba lagi."], en: ["Too many requests", "Wait a few seconds, then try again."] },
  server:      { id: ["Server audio sedang bermasalah", "Ini masalah di sisi server, bukan perangkatmu. Coba lagi sebentar lagi."], en: ["The audio server is having trouble", "This is a server-side issue, not your device. Try again shortly."] },
  network:     { id: ["Koneksi ke stream terputus", "Cek koneksi internetmu, lalu coba lagi."], en: ["Lost connection to the stream", "Check your internet connection and try again."] },
  timeout:     { id: ["Stream tidak merespons", "Koneksi terlalu lambat atau server sedang sibuk."], en: ["The stream isn\u2019t responding", "Your connection is too slow or the server is busy."] },
  decode:      { id: ["Browser gagal memutar audio ini", "File audionya bermasalah. Coba turunkan kualitas/format di Pengaturan \u203a Audio."], en: ["Your browser couldn\u2019t play this audio", "The audio file is faulty. Try a lower quality/format in Settings \u203a Audio."] },
  unsupported: { id: ["Format audio tidak didukung", "Browser ini tidak bisa memutar format tersebut. Ganti format di Pengaturan \u203a Audio."], en: ["Audio format not supported", "This browser can\u2019t play that format. Change it in Settings \u203a Audio."] },
  empty:       { id: ["Server tidak mengirim sumber audio", "Lagu ini belum tersedia. Coba lagi atau laporkan ke dev."], en: ["The server sent no audio source", "This song isn\u2019t available yet. Retry or report it to the dev."] },
  unknown:     { id: ["Lagu tidak bisa diputar", "Terjadi kesalahan yang tidak dikenal. Coba lagi, atau laporkan ke dev."], en: ["This song can\u2019t be played", "Something unexpected went wrong. Retry, or report it to the dev."] },
};

/** Teks untuk UI. `short` dipakai di tempat sempit (mini player / player bar). */
export function describePlaybackError(error, lang = "id") {
  if (!error) return null;
  const set = COPY[error.kind] || COPY.unknown;
  const [title, hint] = lang === "en" ? set.en : set.id;
  return { title, hint, short: lang === "en" ? "Can\u2019t play" : "Tidak bisa diputar" };
}

/** URL stream berisi tiket sementara: kirim host + path yang disamarkan saja. */
export function maskSrc(src) {
  if (!src) return null;
  try {
    const u = new URL(src, typeof location !== "undefined" ? location.href : "http://localhost");
    return `${u.host}${u.pathname.replace(/(\/api\/s\/).+$/, "$1\u2026")}`;
  } catch {
    return null;
  }
}

/** Payload laporan: sengaja tanpa data pribadi & tanpa URL/tiket stream lengkap. */
export function buildReportPayload(error, track, ctx = {}) {
  const artist = typeof track?.artist === "string" ? track.artist : track?.artist?.name;
  return {
    reason: "playback-error",
    auto: !!ctx.auto,
    at: new Date(error?.at || Date.now()).toISOString(),
    error: {
      code: error?.code, kind: error?.kind, stage: error?.stage,
      httpStatus: error?.httpStatus || undefined, mediaCode: error?.mediaCode || undefined,
      mediaName: MEDIA_ERR_NAME[error?.mediaCode] || undefined,
      message: error?.message || undefined, attempts: error?.attempts || 0,
    },
    track: {
      id: track?.id, videoId: track?.videoId || undefined, title: track?.title, artist,
      source: track?.source || "remote", duration: track?.duration || undefined,
    },
    player: {
      src: maskSrc(ctx.src), quality: ctx.quality, format: ctx.format,
      audioFormat: ctx.audioFormat || undefined, inRoom: !!ctx.inRoom, mix: !!ctx.mix,
    },
    env: {
      online: typeof navigator !== "undefined" ? navigator.onLine : undefined,
      visibility: typeof document !== "undefined" ? document.visibilityState : undefined,
      lang: ctx.lang,
      ua: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
      page: typeof location !== "undefined" ? location.pathname : undefined,
    },
  };
}

/** Versi teks (untuk disalin) kalau pengiriman ke server gagal. */
export function reportToText(payload) {
  try { return JSON.stringify(payload, null, 2); } catch { return String(payload?.error?.code || "playback-error"); }
}

/** Kunci dedupe: lagu + kode error. */
export const reportKey = (error) => `${error?.id}|${error?.code}`;
