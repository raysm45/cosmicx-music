import React, { useSyncExternalStore,
  createContext, useContext, useState, useEffect, useRef, useMemo, useCallback,
} from "react";
import { io } from "socket.io-client";
import { Api, SOCKET_ORIGIN, SOCKET_PATH, getAuthToken } from "./lib/api.js";
import { isImpersonating, exitImpersonate } from "./lib/impersonate.js";
import { setPreferredAudioFormat, getPreferredAudioFormat, getPreferredAppleQuality, setPreferredAppleQuality, subscribeAppleQuality, audioFormatFromAppleQuality, audioFormatFromServed, detectAudioFormat } from "./lib/audioFormat.js";
import { qualityKeys, confirmLossless, forgetQuality } from "./lib/qualityMemory.js";
import { clamp, uid, debounce, pickBestAudioMatch, trackArtists } from "./lib/utils.js";
import { makeT } from "./lib/i18n.js";
import { seoState } from "./lib/seo.js";
import { trackArtistsReady, loadTrackArtists } from "./lib/artistProfile.js";
import { useDiscordPresence } from "./lib/discordPresence.js";
import { applyLiquidGlass, isLowEndDevice } from "./lib/perf.js";
import { applyCustomFont, useLocalFont } from "./lib/fonts.js";
import { prepareCover } from "./lib/coverSync.js";
import { prefetchAnimatedArtwork } from "./lib/brand.jsx";
import { buildPlaybackError, buildReportPayload, reportToText, reportKey, describePlaybackError } from "./lib/playbackError.js";

export const EQ_BANDS_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [7, 6, 5, 3, 1, 0, 0, 0, 0, 0],
  treble: [0, 0, 0, 0, 0, 1, 3, 5, 6, 7],
  vocal: [-2, -2, -1, 2, 4, 4, 2, 0, -1, -2],
  electronic: [5, 4, 0, -2, -3, 0, 2, 3, 4, 5],
};
const DEFAULT_EQ = { enabled: false, preset: "flat", preamp: 0, bands: [...EQ_PRESETS.flat] };

/* ---------- Tempo & Pitch ----------
 * Tempo: HTMLMediaElement.playbackRate dengan preservesPitch (time-stretch bawaan browser).
 * Pitch: AudioWorklet pitch-shifter granular (dua grain bertukar dengan jendela sin^2, jumlah gain = 1).
 * Node worklet hanya disambungkan ke grafik saat pitch != 0, jadi biaya CPU nol saat tidak dipakai. */
export const TEMPO_MIN = 0.5;
export const TEMPO_MAX = 2;
export const PITCH_MIN = -6;
export const PITCH_MAX = 6;
export const PITCH_WORKLET_NAME = "cx-pitch-shifter";
export const PITCH_WORKLET_SRC = `
class CxPitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "ratio", defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: "k-rate" }];
  }
  constructor() {
    super();
    this.size = 1 << 15;
    this.mask = this.size - 1;
    this.W = Math.min(Math.round(sampleRate * 0.09), this.size - 8);
    this.bufs = [];
    this.w = 0;
    this.phase = 0;
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output.length) return true;
    const ratio = parameters.ratio[0];
    const chans = output.length;
    while (this.bufs.length < chans) this.bufs.push(new Float32Array(this.size));
    const n = output[0].length;
    const mask = this.mask;
    const W = this.W;
    const step = (1 - ratio) / W;
    for (let i = 0; i < n; i++) {
      this.phase += step;
      if (this.phase >= 1) this.phase -= 1; else if (this.phase < 0) this.phase += 1;
      const p1 = this.phase;
      const p2 = p1 >= 0.5 ? p1 - 0.5 : p1 + 0.5;
      const s1 = Math.sin(Math.PI * p1);
      const s2 = Math.sin(Math.PI * p2);
      const g1 = s1 * s1;
      const g2 = s2 * s2;
      const r1 = this.w - (p1 * W + 1);
      const r2 = this.w - (p2 * W + 1);
      const a1 = Math.floor(r1); const f1 = r1 - a1;
      const a2 = Math.floor(r2); const f2 = r2 - a2;
      for (let c = 0; c < chans; c++) {
        const buf = this.bufs[c];
        const src = input && input.length ? (input[c] || input[0]) : null;
        buf[this.w] = src ? src[i] : 0;
        const x1 = buf[a1 & mask] + (buf[(a1 + 1) & mask] - buf[a1 & mask]) * f1;
        const x2 = buf[a2 & mask] + (buf[(a2 + 1) & mask] - buf[a2 & mask]) * f2;
        output[c][i] = x1 * g1 + x2 * g2;
      }
      this.w = (this.w + 1) & mask;
    }
    return true;
  }
}
registerProcessor("${PITCH_WORKLET_NAME}", CxPitchShifter);
`;

export function pitchSupported() {
  return typeof window !== "undefined" && !!window.isSecureContext && typeof window.AudioWorkletNode !== "undefined";
}

async function ensurePitchNode(graph) {
  if (graph.pitchNode) return graph.pitchNode;
  if (graph.pitchFailed || !pitchSupported() || !graph.ctx.audioWorklet) return null;
  if (!graph.pitchLoading) {
    graph.pitchLoading = (async () => {
      let url = null;
      try {
        url = URL.createObjectURL(new Blob([PITCH_WORKLET_SRC], { type: "application/javascript" }));
        await graph.ctx.audioWorklet.addModule(url);
        graph.pitchNode = new AudioWorkletNode(graph.ctx, PITCH_WORKLET_NAME, {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit",
        });
      } catch {
        graph.pitchFailed = true;
      } finally {
        if (url) URL.revokeObjectURL(url);
        graph.pitchLoading = null;
      }
      return graph.pitchNode || null;
    })();
  }
  return graph.pitchLoading;
}

/** Atur pitch (semiton). Aman dipanggil berulang; hasil akhir selalu mengikuti nilai terbaru. */
export async function applyPitchToGraph(graph, semitones) {
  graph.pitchTarget = semitones;
  const settle = (node) => {
    const want = graph.pitchTarget;
    if (want !== 0 && node) {
      node.parameters.get("ratio").value = Math.pow(2, want / 12);
      if (!graph.pitchOn) {
        graph.pitchBus.disconnect();
        graph.pitchBus.connect(node);
        node.connect(graph.preamp);
        graph.pitchOn = true;
      }
    } else if (graph.pitchOn) {
      graph.pitchBus.disconnect();
      try { graph.pitchNode?.disconnect(); } catch { /* sudah terlepas */ }
      graph.pitchBus.connect(graph.preamp);
      graph.pitchOn = false;
    }
  };
  if (semitones === 0) { settle(graph.pitchNode || null); return true; }
  const node = await ensurePitchNode(graph);
  settle(node);
  return !!node;
}

export const FONT_STACKS = {
  default: null,
  inter: "'Inter', -apple-system, sans-serif",
  applemusic: "-apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Inter', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  roboto: "'Roboto', -apple-system, sans-serif",
  opensans: "'Open Sans', -apple-system, sans-serif",
  lato: "'Lato', -apple-system, sans-serif",
  montserrat: "'Montserrat', -apple-system, sans-serif",
  poppins: "'Poppins', -apple-system, sans-serif",
  systemui: "system-ui, -apple-system, 'Segoe UI', sans-serif",
};
const GOOGLE_FONT_QUERY = {
  inter: "Inter:wght@400;500;600;700;800",
  roboto: "Roboto:wght@400;500;700",
  opensans: "Open+Sans:wght@400;500;600;700",
  lato: "Lato:wght@400;500;700",
  montserrat: "Montserrat:wght@400;500;600;700",
  poppins: "Poppins:wght@400;500;600;700",
};
const playbackTimeStore = { value: 0, subs: new Set() };
function setPlaybackTime(v) {
  const next = typeof v === "number" && isFinite(v) ? v : 0;
  if (playbackTimeStore.value === next) return;
  playbackTimeStore.value = next;
  playbackTimeStore.subs.forEach((fn) => fn());
}
function subscribePlaybackTime(fn) {
  playbackTimeStore.subs.add(fn);
  return () => playbackTimeStore.subs.delete(fn);
}
export const getPlaybackTime = () => playbackTimeStore.value;
export function usePlayerTime() {
  return useSyncExternalStore(subscribePlaybackTime, getPlaybackTime, getPlaybackTime);
}

const UICtx = createContext(null);
export function useUI() { return useContext(UICtx); }

export const SIDEBAR_MIN_W = 240;
export const SIDEBAR_MAX_W = 420;
export const SIDEBAR_COLLAPSED_W = 80;
export const RIGHTPANEL_MIN_W = 260;
export const RIGHTPANEL_MAX_W = 440;
export const RIGHTPANEL_COLLAPSED_W = 56;
export const RIGHTPANEL_PEEK_W = 52;
const PANEL_PREFS_KEY = "cosmicx_panel_prefs";
const SETTINGS_CACHE_KEY = "cosmicx_settings_cache_v1";
const PLAYBACK_STATE_KEY = "cosmicx_playback_state_v1";
const PLAYBACK_STATE_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const DEFAULT_PANEL_PREFS = {
  sidebarWidth: 300,
  sidebarCollapsed: false,
  rightPanelWidth: 300,
  rightPanelCollapsed: false,
};
function loadPanelPrefs() {
  try {
    const raw = localStorage.getItem(PANEL_PREFS_KEY);
    if (!raw) return DEFAULT_PANEL_PREFS;
    const parsed = JSON.parse(raw);
    return {
      sidebarWidth: clamp(Number(parsed.sidebarWidth) || DEFAULT_PANEL_PREFS.sidebarWidth, SIDEBAR_MIN_W, SIDEBAR_MAX_W),
      sidebarCollapsed: !!parsed.sidebarCollapsed,
      rightPanelWidth: clamp(Number(parsed.rightPanelWidth) || DEFAULT_PANEL_PREFS.rightPanelWidth, RIGHTPANEL_MIN_W, RIGHTPANEL_MAX_W),
      rightPanelCollapsed: !!parsed.rightPanelCollapsed,
    };
  } catch { return DEFAULT_PANEL_PREFS; }
}

// Lagu terakhir didengar disimpan per akun: "<key>:<userId>" (tamu = "guest"), jadi ganti akun tidak membawa antrean akun lain.
const playbackKeyFor = (userId) => `${PLAYBACK_STATE_KEY}:${userId ? `u${userId}` : "guest"}`;

function savePlaybackState(userKey, state) {
  if (!userKey) return;
  try {
    localStorage.setItem(userKey, JSON.stringify({ ...state, savedAt: Date.now() }));
  } catch { }
}

function loadPlaybackState(userKey) {
  try {
    // key lama (global, tidak diketahui pemiliknya) dibuang supaya tidak bocor ke akun mana pun
    localStorage.removeItem(PLAYBACK_STATE_KEY);
    if (!userKey) return null;
    const raw = localStorage.getItem(userKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.queueList) || !parsed.queueList.length) return null;
    if (!Array.isArray(parsed.order) || !parsed.order.length) return null;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > PLAYBACK_STATE_MAX_AGE_MS) return null;
    return parsed;
  } catch { return null; }
}

function clearPlaybackState(userKey) {
  try { localStorage.removeItem(PLAYBACK_STATE_KEY); if (userKey) localStorage.removeItem(userKey); } catch { }
}

function defaultThemeForSeason() {
  try {
    const d = new Date();
    const m = d.getMonth(), day = d.getDate();
    if ((m === 9) || (m === 10 && day <= 2)) return "halloween";
  } catch {}
  return "black";
}

const OUTPUT_DEVICE_KEY = "cosmicx_output_device";

const MIX_CURVE_LEN = 256;
const MIX_CURVE_OUT = new Float32Array(MIX_CURVE_LEN);
const MIX_CURVE_IN = new Float32Array(MIX_CURVE_LEN);
for (let i = 0; i < MIX_CURVE_LEN; i++) {
  const p = i / (MIX_CURVE_LEN - 1);
  const e = p * p * p * (p * (p * 6 - 15) + 10);
  MIX_CURVE_OUT[i] = Math.cos(e * Math.PI / 2);
  MIX_CURVE_IN[i] = Math.sin(e * Math.PI / 2);
}
const SILENT_WAV = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
function readSavedOutputDevice() {
  try {
    const raw = localStorage.getItem(OUTPUT_DEVICE_KEY);
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v.id === "string" && v.id ? { id: v.id, label: String(v.label || "") } : null;
  } catch { return null; }
}

const DEFAULT_SETTINGS = {
  audioQuality: "full",
  audioFormat: "flac",
  autoplay: true,
  reportPlaybackErrors: true,
  crossfadeSeconds: 0,
  mixEnabled: true,
  mixSeconds: 8,
  volumeDefault: 0.7,
  normalizeVolume: true,
  explicitContent: true,
  equalizer: DEFAULT_EQ,
  tempo: 1,
  pitch: 0,

  theme: defaultThemeForSeason(),
  customThemeCss: "",
  language: "en",
  fontFamily: "default",
  fontUrl: "",
  fontScale: 100,
  compactRows: false,
  compactArtists: false,
  compactAlbums: false,
  artistBanners: true,
  reducedMotion: false,
  highContrast: false,
  liquidGlass: false,

  waveformSeekbar: false,
  coverBackground: true,
  coverTheme: false,
  dynamicColors: false,
  noRoundCover: false,
  tiltCover: false,
  tiltDistance: 10,
  tiltSpeed: 240,
  cdCoverSpin: false,
  animatedArtwork: true,

  visualizerEnabled: false,
  visualizerStyle: "butterchurn",
  visualizerMode: "solid",
  visualizerPreset: "auto",
  visualizerSensitivity: 60,
  visualizerBrightness: 100,
  cyclePresets: false,
  cycleDuration: 30,
  randomizePresets: false,

  showRecommendedSongs: true,
  showRecommendedAlbums: true,
  showRecommendedArtists: true,
  showJumpBackIn: true,
  showEditorsPicks: false,
  shuffleEditorsPicks: false,
  editorsPicksSource: "current",

  showNavHome: true,
  showNavSearch: true,
  showNavLibrary: true,
  showNavRooms: true,
  showNavShorts: true,
  showSideAbout: false,
  showSideDiscord: false,
  showSideGithub: false,
  donationReminders: false,
  closeModalsOnNavigation: false,
  interceptBackToCloseModals: false,
  nowPlayingView: "album",
  fullscreenCoverClick: "exit",
  lyricsFontSize: "md",

  notifyRoomInvite: true,
  autoJoinRoomAudio: true,
  hostOnlyControlDefault: false,
  roomVisibilityDefault: "public",
  historyEnabled: true,
  searchHistoryEnabled: true,
  discordPresence: false,
  discordPresenceLyrics: true,
};

function migrateSettings(obj) {
  const next = { ...obj };
  if (next.theme === "forest") next.theme = "black";
  if (next.visualizerPreset === "matrix") next.visualizerPreset = "auto";
  next.liquidGlass = false;
  next.audioQuality = "full";
  return next;
}
const LG_FLAG = "cosmicx_lg_v2";
function forceLiquidGlassOnce(obj) {
  return obj;
}
function loadCachedSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_CACHE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT_SETTINGS;
    return forceLiquidGlassOnce(migrateSettings({ ...DEFAULT_SETTINGS, ...parsed }));
  } catch { return DEFAULT_SETTINGS; }
}
function saveCachedSettings(s) {
  try { localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(s)); localStorage.setItem(LG_FLAG, "1"); } catch {}
}

export function UIProvider({ children }) {
  const [authUser, setAuthUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const authUserIdRef = useRef(null);
  authUserIdRef.current = authUser?.id ?? null;
  const [settings, setSettings] = useState(loadCachedSettings);
  const [theme, setTheme] = useState(() => {
    const cached = loadCachedSettings();
    return typeof cached.theme === "string" && cached.theme && cached.theme !== "dark" ? cached.theme : "black";
  });
  const [toasts, setToasts] = useState([]);
  const [contextMenu, setContextMenu] = useState(null);
  const [addToPlaylistTarget, setAddToPlaylistTarget] = useState(null);
  const [creditsTrack, setCreditsTrack] = useState(null);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [sidebarQueueOpen, setSidebarQueueOpen] = useState(false);
  const [sidebarLyricsOpen, setSidebarLyricsOpen] = useState(false);
  const [mobileQueueOpen, setMobileQueueOpen] = useState(false);
  const [panelPrefs, setPanelPrefs] = useState(loadPanelPrefs);

  useEffect(() => {
    try { localStorage.setItem(PANEL_PREFS_KEY, JSON.stringify(panelPrefs)); } catch {}
  }, [panelPrefs]);

  useEffect(() => {
    Api.me()
      .then((u) => setAuthUser(u))
      .catch(() => setAuthUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!authUser) return;
    Api.getSettings()
      .then((s) => {
        const local = loadCachedSettings();
        const base = migrateSettings({ ...DEFAULT_SETTINGS, ...local, ...(s || {}) });
        const merged = forceLiquidGlassOnce(base);
        setSettings(merged);
        saveCachedSettings(merged);
        setTheme(typeof merged.theme === "string" && merged.theme && merged.theme !== "dark" ? merged.theme : "black");
      })
      .catch(() => {});
  }, [authUser]);

  useEffect(() => {
    if (theme !== "system") {
      document.documentElement.dataset.theme = theme || "black";
      const tc = document.querySelector('meta[name="theme-color"]');
      if (tc) tc.setAttribute("content", theme === "halloween" ? "#0D0714" : theme === "premium" ? "#F6F2EC" : ["white", "latte", "salmon"].includes(theme) ? "#FFFFFF" : "#000000");
      return undefined;
    }
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const apply = () => { document.documentElement.dataset.theme = mq.matches ? "white" : "black"; };
    apply();
    if (mq.addEventListener) {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
    mq.addListener(apply);
    return () => mq.removeListener(apply);
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.compact = settings.compactRows ? "true" : "false";
  }, [settings.compactRows]);
  useEffect(() => {
    document.documentElement.dataset.reducedMotion = settings.reducedMotion ? "true" : "false";
  }, [settings.reducedMotion]);
  useEffect(() => {
    document.documentElement.dataset.contrast = settings.highContrast ? "high" : "normal";
  }, [settings.highContrast]);
  useEffect(() => {
    applyLiquidGlass(settings.liquidGlass);
  }, [settings.liquidGlass]);
  useEffect(() => {
    setPreferredAudioFormat(settings.audioFormat);
  }, [settings.audioFormat]);

  const localFont = useLocalFont();
  useEffect(() => {
    const root = document.documentElement;
    const applyStack = (customStack) => {
      const stack = customStack || (FONT_STACKS[settings.fontFamily] ?? FONT_STACKS.default);
      if (stack) {
        root.style.setProperty("--font-display", stack);
        root.style.setProperty("--font-body", stack);
      } else {
        root.style.removeProperty("--font-display");
        root.style.removeProperty("--font-body");
      }
    };
    const custom = applyCustomFont({ fontUrl: settings.fontUrl, localFont }, applyStack);
    const gq = custom.active ? null : GOOGLE_FONT_QUERY[settings.fontFamily];
    let link = document.getElementById("cosmicx-gfont");
    if (gq) {
      if (!link) { link = document.createElement("link"); link.id = "cosmicx-gfont"; link.rel = "stylesheet"; document.head.appendChild(link); }
      link.href = `https://fonts.googleapis.com/css2?family=${gq}&display=swap`;
    } else if (link) link.remove();
    return custom.cleanup;
  }, [settings.fontFamily, settings.fontUrl, localFont]);

  useEffect(() => {
    const scale = Number(settings.fontScale) || 100;
    const el = () => document.getElementById("cosmicx-content-scroll");
    el()?.style.setProperty("zoom", scale === 100 ? "" : String(scale / 100));
    return () => { el()?.style.removeProperty("zoom"); };
  }, [settings.fontScale]);

  useEffect(() => {
    const css = settings.customThemeCss || "";
    let el = document.getElementById("cosmicx-custom-theme-css");
    if (!css.trim()) { el?.remove(); return; }
    if (!el) { el = document.createElement("style"); el.id = "cosmicx-custom-theme-css"; document.head.appendChild(el); }
    el.textContent = css;
    return () => { document.getElementById("cosmicx-custom-theme-css")?.remove(); };
  }, [settings.customThemeCss]);

  const t = useCallback((key, fallback) => makeT(settings.language)(key, fallback), [settings.language]);

  const pushToast = useCallback((message) => {
    const id = uid("toast");
    setToasts((t) => [...t, { id, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800);
  }, []);

  const login = useCallback(() => { window.location.href = Api.discordLoginUrl(); }, []);
  const loginGoogle = useCallback(() => { window.location.href = Api.googleLoginUrl(); }, []);
  const loggingOutRef = useRef(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const logout = useCallback(async () => {
    if (isImpersonating()) { exitImpersonate(); return; }
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    setAuthUser(null);
    clearPlaybackState(playbackKeyFor(authUserIdRef.current));
    const withTimeout = (promise, ms) => Promise.race([
      promise,
      new Promise((resolve) => setTimeout(resolve, ms)),
    ]);
    try {
      await withTimeout(Api.logout(), 3000);
    } catch {}
    window.location.href = "/";
  }, []);

  const pendingSettingsPatchRef = useRef({});
  const flushSettingsRef = useRef(null);
  if (!flushSettingsRef.current) {
    flushSettingsRef.current = debounce(async (onError) => {
      const patch = pendingSettingsPatchRef.current;
      if (!Object.keys(patch).length) return;
      pendingSettingsPatchRef.current = {};
      try { await Api.putSettings(patch); } catch { onError(); }
    }, 600);
  }

  const updateSettings = useCallback((patch) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveCachedSettings(next);
      return next;
    });
    if (patch.theme) setTheme(patch.theme);
    pendingSettingsPatchRef.current = { ...pendingSettingsPatchRef.current, ...patch };
    flushSettingsRef.current(() => pushToast(t("toastSettingsSaveFailed")));
  }, [pushToast, t]);

  const resetSettings = useCallback(async () => {
    setSettings(DEFAULT_SETTINGS);
    saveCachedSettings(DEFAULT_SETTINGS);
    setTheme("black");
    try { await Api.resetSettings(); } catch {  }
  }, []);

  const toggleTheme = useCallback(() => {
    updateSettings({ theme: theme === "black" ? "white" : "black" });
  }, [theme, updateSettings]);

  const ctxOpenSeq = useRef(0);
  const openContextMenu = useCallback((x, y, items) => {
    const track = (items && items.track) || null;
    const seq = ++ctxOpenSeq.current;
    const show = () => { if (seq === ctxOpenSeq.current) setContextMenu({ x, y, items, track }); };
    if (!track || trackArtistsReady(track)) { show(); return; }
    Promise.race([loadTrackArtists(track), new Promise((r) => setTimeout(r, 900))]).then(show);
  }, []);
  const closeContextMenu = useCallback(() => { ctxOpenSeq.current++; setContextMenu(null); }, []);

  const openAddToPlaylist = useCallback((track) => setAddToPlaylistTarget(track), []);
  const closeAddToPlaylist = useCallback(() => setAddToPlaylistTarget(null), []);

  const openCredits = useCallback((track) => setCreditsTrack(track), []);
  const closeCredits = useCallback(() => setCreditsTrack(null), []);

  const openLyrics = useCallback(() => setLyricsOpen(true), []);
  const closeLyrics = useCallback(() => setLyricsOpen(false), []);
  const toggleLyrics = useCallback(() => setLyricsOpen((o) => !o), []);
  const toggleSidebarQueue = useCallback(() => { setSidebarQueueOpen((o) => !o); setSidebarLyricsOpen(false); }, []);
  const closeSidebarQueue = useCallback(() => setSidebarQueueOpen(false), []);
  const toggleSidebarLyrics = useCallback(() => { setSidebarLyricsOpen((o) => !o); setSidebarQueueOpen(false); }, []);
  const closeSidebarLyrics = useCallback(() => setSidebarLyricsOpen(false), []);
  const openMobileQueue = useCallback(() => { setLyricsOpen(false); setMobileQueueOpen(true); }, []);
  const closeMobileQueue = useCallback(() => setMobileQueueOpen(false), []);

  const setSidebarWidth = useCallback((w) => {
    setPanelPrefs((p) => ({ ...p, sidebarWidth: clamp(Math.round(w), SIDEBAR_MIN_W, SIDEBAR_MAX_W) }));
  }, []);
  const setRightPanelWidth = useCallback((w) => {
    setPanelPrefs((p) => ({ ...p, rightPanelWidth: clamp(Math.round(w), RIGHTPANEL_MIN_W, RIGHTPANEL_MAX_W) }));
  }, []);
  const toggleSidebarCollapsed = useCallback(() => {
    setPanelPrefs((p) => ({ ...p, sidebarCollapsed: !p.sidebarCollapsed }));
  }, []);
  const toggleRightPanelCollapsed = useCallback(() => {
    setPanelPrefs((p) => ({ ...p, rightPanelCollapsed: !p.rightPanelCollapsed }));
  }, []);
  const [rightPanelPeek, setRightPanelPeek] = useState(false);

  const value = {
    authUser, authChecked, login, loginGoogle, logout, loggingOut,
    settings, updateSettings, resetSettings,
    theme, toggleTheme, t,
    toasts, pushToast,
    contextMenu, openContextMenu, closeContextMenu,
    addToPlaylistTarget, openAddToPlaylist, closeAddToPlaylist,
    creditsTrack, openCredits, closeCredits,
    lyricsOpen, openLyrics, closeLyrics, toggleLyrics,
    sidebarQueueOpen, toggleSidebarQueue, closeSidebarQueue,
    sidebarLyricsOpen, toggleSidebarLyrics, closeSidebarLyrics,
    mobileQueueOpen, openMobileQueue, closeMobileQueue,
    sidebarWidth: panelPrefs.sidebarWidth,
    sidebarCollapsed: panelPrefs.sidebarCollapsed,
    setSidebarWidth,
    toggleSidebarCollapsed,
    rightPanelWidth: panelPrefs.rightPanelWidth,
    rightPanelCollapsed: panelPrefs.rightPanelCollapsed,
    setRightPanelWidth,
    toggleRightPanelCollapsed,
    rightPanelPeek, setRightPanelPeek,
  };
  return <UICtx.Provider value={value}>{children}</UICtx.Provider>;
}

const PlayerCtx = createContext(null);
export function usePlayer() { return useContext(PlayerCtx); }

const LOCAL_AUDIO_EXT_RE = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|wma|alac|aiff|aif)$/i;
const LOCAL_MIN_DURATION_SECONDS = 60;

function localExtOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function probeLocalAudioDuration(url) {
  return new Promise((resolve) => {
    if (typeof Audio === "undefined") { resolve(null); return; }
    const probe = new Audio();
    let done = false;
    const finish = (duration) => {
      if (done) return;
      done = true;
      probe.removeEventListener("loadedmetadata", onMeta);
      probe.removeEventListener("error", onError);
      resolve(duration);
    };
    const onMeta = () => finish(isFinite(probe.duration) ? probe.duration : null);
    const onError = () => finish(null);
    probe.addEventListener("loadedmetadata", onMeta);
    probe.addEventListener("error", onError);
    probe.preload = "metadata";
    probe.src = url;
    setTimeout(() => finish(null), 8000);
  });
}

const AUTOPLAY_CACHE_PREFIX = "cx.autoplay.v2:";
const AUTOPLAY_CACHE_TTL = 24 * 60 * 60 * 1000;
const AUTOPLAY_MAX = 200;

function autoplaySeedKey(track) {
  const id = track?.videoId || track?.id;
  return id ? String(id) : null;
}

function loadAutoplayCache(key) {
  if (!key || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(AUTOPLAY_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return null;
    if (Date.now() - (parsed.at || 0) > AUTOPLAY_CACHE_TTL) return null;
    return parsed.items;
  } catch { return null; }
}

function saveAutoplayCache(key, items) {
  if (!key || typeof localStorage === "undefined") return;
  try { localStorage.setItem(AUTOPLAY_CACHE_PREFIX + key, JSON.stringify({ at: Date.now(), items })); } catch {}
}

function normalizeTrack(raw) {
  if (!raw) return null;
  if (raw.source === "local") {
    return {
      id: raw.id, videoId: null, title: raw.title,
      artist: raw.artist || { name: "My device" },
      album: null, cover: raw.cover || null,
      duration: raw.duration || null, preview: null,
      explicit: false,
      source: "local", localUrl: raw.localUrl, fileExt: raw.fileExt || null,
    };
  }
  if (raw.videoId && !raw.artist?.id) {
    return {
      id: raw.videoId, videoId: raw.videoId, title: raw.title,
      artist: raw.artist ? (typeof raw.artist === "string" ? { name: raw.artist } : raw.artist) : null,
      artists: raw.artists || null,
      album: raw.album || null, cover: raw.thumbnail || raw.cover || null,
      duration: raw.duration || null, preview: null,
      explicit: !!raw.explicit,
      source: "youtube",
    };
  }
  return {
    id: String(raw.id), videoId: raw.videoId || null, title: raw.title,
    artist: raw.artist || null, artists: raw.artists || null, album: raw.album || null,
    cover: raw.cover || raw.image || raw.banner || null,
    duration: raw.duration || null, preview: raw.preview || null,
    explicit: !!raw.explicit,
    trackPosition: raw.trackPosition, source: "deezer",
  };
}

export function PlayerProvider({ children }) {
  const { authUser, authChecked, settings, pushToast, t } = useUI();
  // key penyimpanan lagu terakhir milik akun yang aktif; null = belum tahu siapa yang login
  const playbackKeyRef = useRef(null);

  const [queueList, setQueueList] = useState([]);
  const [order, setOrder] = useState([]);
  const [posInOrder, setPosInOrder] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const setCurrentTime = setPlaybackTime;
  const [clipDuration, setClipDuration] = useState(0);
  const [isPreviewClip, setIsPreviewClip] = useState(true);
  const [audioFormat, setAudioFormat] = useState(null);
  const [appleQuality, setAppleQualityState] = useState(getPreferredAppleQuality);
  const [switchingQualityId, setSwitchingQualityId] = useState(null);
  const [volume, setVolumeState] = useState(0.7);
  useEffect(() => subscribeAppleQuality(setAppleQualityState), []);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState("off");
  const [liked, setLiked] = useState(() => new Set());
  const [playlists, setPlaylists] = useState([]);
  const [followedArtists, setFollowedArtists] = useState([]);
  const [savedAlbums, setSavedAlbums] = useState([]);
  const [loadingAudio, setLoadingAudio] = useState(false);
  // Error pemutaran yang sudah final (setelah semua percobaan ulang gagal). null = tidak ada error.
  const [playbackError, setPlaybackError] = useState(null);
  const [loadNonce, setLoadNonce] = useState(0);
  const [outputDevice, setOutputDeviceState] = useState(readSavedOutputDevice);
  const [playSource, setPlaySource] = useState(null);

  const [localTracks, setLocalTracks] = useState([]);
  const [localScan, setLocalScan] = useState({ scanning: false, checked: 0, total: 0, found: 0 });
  const localObjectUrlsRef = useRef([]);
  useEffect(() => () => { localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const audioGraphRef = useRef(null);
  const fadeTimerRef = useRef(null);
  const wasFadedOutRef = useRef(false);

  const [room, setRoom] = useState(null);
  const [publicRooms, setPublicRooms] = useState([]);
  const [roomError, setRoomError] = useState(null);
  const [roomSyncTick, setRoomSyncTick] = useState(0);
  const roomSyncRef = useRef(null);
  const roomRef = useRef(null);
  const roomTrackEndedRef = useRef(null);
  const roomAdvanceKeyRef = useRef(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [autoList, setAutoList] = useState([]);
  const [autoCursor, setAutoCursor] = useState(-1);
  const [inAuto, setInAuto] = useState(false);
  const autoListRef = useRef([]);
  useEffect(() => { autoListRef.current = autoList; }, [autoList]);
  const autoCursorRef = useRef(-1);
  useEffect(() => { autoCursorRef.current = autoCursor; }, [autoCursor]);
  const inAutoRef = useRef(false);
  useEffect(() => { inAutoRef.current = inAuto; }, [inAuto]);
  const autoSeedKeyRef = useRef(null);
  const autoSeqRef = useRef(0);
  const autoPendingRef = useRef(new Map());
  const autoExtendingRef = useRef(false);
  const [autoSeedPin, setAutoSeedPin] = useState(null);
  const queueListRef = useRef([]);
  useEffect(() => { queueListRef.current = queueList; }, [queueList]);

  const autoSeedTrack = useMemo(() => {
    if (autoSeedPin) return autoSeedPin;
    if (!queueList.length || !order.length) return null;
    return queueList[order[order.length - 1]] || null;
  }, [autoSeedPin, queueList, order]);
  const autoSeedTrackRef = useRef(null);
  useEffect(() => { autoSeedTrackRef.current = autoSeedTrack; }, [autoSeedTrack]);

  const recordHistory = useCallback((track) => {
    if (!track || !authUser || settings.historyEnabled === false) return;
    Api.addHistory(track.videoId || track.id, {
      title: track.title, artistName: track.artist?.name || null, artists: trackArtists(track),
      thumbnail: track.cover, albumId: track.album?.id || null, albumTitle: track.album?.title || null,
      duration: track.duration, explicit: !!track.explicit,
    }).catch(() => {});
  }, [authUser, settings.historyEnabled]);

  const loadAutoTracks = useCallback((seedTrack) => {
    const key = autoplaySeedKey(seedTrack) || `${seedTrack?.title || ""}|${seedTrack?.artist?.name || ""}`;
    const pending = autoPendingRef.current.get(key);
    if (pending) return pending;
    const args = seedTrack?.source === "deezer"
      ? { trackId: seedTrack.id }
      : { title: seedTrack?.title || "", artist: seedTrack?.artist?.name || "" };
    const p = Api.similar(args)
      .then((res) => (res?.items || []).map(normalizeTrack).filter(Boolean))
      .catch(() => [])
      .finally(() => { autoPendingRef.current.delete(key); });
    autoPendingRef.current.set(key, p);
    return p;
  }, []);

  const removeFromAuto = useCallback((trackId) => {
    const list = autoListRef.current;
    const idx = list.findIndex((t) => String(t.id) === String(trackId));
    if (idx < 0) return;
    setAutoList(list.filter((_, i) => i !== idx));
    if (idx <= autoCursorRef.current) setAutoCursor((c) => Math.max(c - 1, -1));
  }, []);

  const advanceAutoFrom = useCallback((list, nextIdx) => {
    const track = list?.[nextIdx];
    if (!track) return false;
    setAutoCursor(nextIdx);
    setInAuto(true);
    setIsPlaying(true);
    recordHistory(track);
    return true;
  }, [recordHistory]);

  const advanceAuto = useCallback(
    () => advanceAutoFrom(autoListRef.current, autoCursorRef.current + 1),
    [advanceAutoFrom]
  );

  const extendAuto = useCallback(async () => {
    if (autoExtendingRef.current) return null;
    const list = autoListRef.current;
    if (list.length >= AUTOPLAY_MAX) return null;
    const last = list[list.length - 1] || autoSeedTrackRef.current;
    if (!last) return null;
    autoExtendingRef.current = true;
    try {
      const items = await loadAutoTracks(last);
      const skip = new Set(autoListRef.current.map((t) => String(t.id)));
      queueListRef.current.forEach((t) => skip.add(String(t.id)));
      skip.add(String(last.id));
      const extra = items.filter((t) => !skip.has(String(t.id)));
      if (!extra.length) return null;
      const nextList = [...autoListRef.current, ...extra].slice(0, AUTOPLAY_MAX);
      setAutoList(nextList);
      saveAutoplayCache(autoSeedKeyRef.current, nextList);
      return nextList;
    } catch {
      return null;
    } finally {
      autoExtendingRef.current = false;
    }
  }, [loadAutoTracks]);
  const addToQueueEndRef = useRef(null);
  const socketRef = useRef(null);

  const audioRef = useRef((() => {
    if (typeof Audio === "undefined") return null;
    const a = new Audio();
    a.crossOrigin = "anonymous";
    return a;
  })());
  const preloadAudioRef = useRef((() => {
    if (typeof Audio === "undefined") return null;
    const a = new Audio();
    a.crossOrigin = "anonymous";
    a.preload = "auto";
    a.muted = true;
    return a;
  })());
  const altAudioRef = useRef((() => {
    if (typeof Audio === "undefined") return null;
    const a = new Audio();
    a.crossOrigin = "anonymous";
    a.preload = "auto";
    return a;
  })());
  const mixRef = useRef({ active: false, starting: false, token: 0, targetId: null, nextPos: -1, nextAuto: false, nextAutoCursor: -1, resolved: null });
  const mixBlockedKeyRef = useRef(null);
  const nextResolvedRef = useRef(null);
  const skipLoadKeyRef = useRef(null);
  const handoffRef = useRef(null);
  const mixTickRef = useRef(null);
  const abortMixRef = useRef(null);
  const finalizeMixRef = useRef(null);
  const [isMixing, setIsMixing] = useState(false);
  const promptCast = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return { ok: false, reason: "unsupported" };
    if (!audio.remote || typeof audio.remote.prompt !== "function") {
      return { ok: false, reason: "unsupported" };
    }
    try {
      await audio.remote.prompt();
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: "cancelled" };
    }
  }, []);

  const getAudioSrc = useCallback(() => {
    const audio = audioRef.current;
    return audio?.currentSrc || audio?.src || null;
  }, []);

  const progressElsRef = useRef(new Map());
  const resolvedFullCache = useRef(new Map());
  const recoveringRef = useRef(false);
  const recoverPlaybackRef = useRef(null);
  const retryPlaybackRef = useRef(null);
  const loadStartedAtRef = useRef(0);
  const srcAssignedAtRef = useRef(0);
  const lastProgressSampleRef = useRef({ time: 0, at: 0, epoch: 0 });
  const autoResumeOnOnlineRef = useRef(false);
  const inRoomRef = useRef(false);
  const retryCountRef = useRef(0);
  const isPlayingRef = useRef(false);
  // true hanya kalau elemen <audio> sudah memuat sumber milik lagu yang sedang aktif.
  // Selama false (lagu baru masih dicari sumbernya) tidak boleh ada play()/ended/nudge yang jalan,
  // kalau tidak lagu SEBELUMNYA ikut terputar lagi sampai habis lalu memicu "next".
  const srcReadyRef = useRef(false);
  const loadEpochRef = useRef(0);
  const forceFreshRef = useRef(false);
  const playbackErrorRef = useRef(null);
  const reportedRef = useRef(new Set());
  const reportUnsupportedRef = useRef(false);
  const pendingResumeTimeRef = useRef(0);
  const restoredOnceRef = useRef(false);

  useEffect(() => {
    if (restoredOnceRef.current) return;
    if (!authChecked) return;
    restoredOnceRef.current = true;
    playbackKeyRef.current = playbackKeyFor(authUser?.id);
    const saved = loadPlaybackState(playbackKeyRef.current);
    if (!saved) return;
    setQueueList(saved.queueList);
    setOrder(saved.order);
    setPosInOrder(Math.min(Math.max(saved.posInOrder || 0, 0), saved.order.length - 1));
    setAutoSeedPin(saved.queueList[saved.queueList.length - 1] || null);
    if (saved.shuffle) setShuffle(true);
    if (saved.repeat === "all" || saved.repeat === "one") setRepeat(saved.repeat);
    if (typeof saved.volume === "number") setVolumeState(clamp(saved.volume, 0, 1));
    if (saved.muted) setMuted(true);
    if (saved.playSource) setPlaySource(saved.playSource);
    pendingResumeTimeRef.current = typeof saved.currentTime === "number" ? saved.currentTime : 0;
    if (saved.inAuto && Array.isArray(saved.autoList) && saved.autoList.length) {
      const cur = Math.min(Math.max(saved.autoCursor || 0, 0), saved.autoList.length - 1);
      setAutoList(saved.autoList);
      setAutoCursor(cur);
      setInAuto(true);
      if (saved.autoSeedKey) autoSeedKeyRef.current = saved.autoSeedKey;
    }
  }, [authChecked, authUser]);

  const playbackSnapshotRef = useRef(null);
  useEffect(() => {
    playbackSnapshotRef.current = { queueList, order, posInOrder, shuffle, repeat, volume, muted, playSource, inAuto, autoCursor, autoList };
  }, [queueList, order, posInOrder, shuffle, repeat, volume, muted, playSource, inAuto, autoCursor, autoList]);
  const orderPosRef = useRef({ order, posInOrder });
  useEffect(() => {
    orderPosRef.current = { order, posInOrder };
  }, [order, posInOrder]);

  const savePlaybackSnapshotNow = useCallback(() => {
    const userKey = playbackKeyRef.current;
    if (!userKey) return;
    const snap = playbackSnapshotRef.current;
    if (!snap || !snap.queueList?.length || !snap.order?.length) { clearPlaybackState(userKey); return; }
    savePlaybackState(userKey, { ...snap, autoSeedKey: autoSeedKeyRef.current, currentTime: audioRef.current?.currentTime || 0 });
  }, []);

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === "hidden") savePlaybackSnapshotNow(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", savePlaybackSnapshotNow);
    const interval = setInterval(() => { if (isPlayingRef.current) savePlaybackSnapshotNow(); }, 20000);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", savePlaybackSnapshotNow);
      clearInterval(interval);
    };
  }, [savePlaybackSnapshotNow]);

  const ensureAudioGraph = useCallback(() => {
    if (audioGraphRef.current) return audioGraphRef.current;
    const audio = audioRef.current;
    if (!audio || typeof window === "undefined") return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      const ctx = new Ctx();
      const savedOut = readSavedOutputDevice();
      if (savedOut && typeof ctx.setSinkId === "function") ctx.setSinkId(savedOut.id).catch(() => {});
      const preamp = ctx.createGain();
      const pitchBus = ctx.createGain();
      pitchBus.connect(preamp);
      const bands = EQ_BANDS_HZ.map((freq) => {
        const f = ctx.createBiquadFilter();
        f.type = "peaking";
        f.frequency.value = freq;
        f.Q.value = 1.1;
        f.gain.value = 0;
        return f;
      });
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 20;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.01;
      compressor.release.value = 0.2;
      const fadeGain = ctx.createGain();
      fadeGain.gain.value = 1;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;

      const inputs = new Map();
      [audio, altAudioRef.current].forEach((el) => {
        if (!el) return;
        const src = ctx.createMediaElementSource(el);
        const gain = ctx.createGain();
        gain.gain.value = 1;
        src.connect(gain);
        gain.connect(pitchBus);
        inputs.set(el, { source: src, gain });
      });
      const source = inputs.get(audio).source;
      let node = preamp;
      bands.forEach((b) => { node.connect(b); node = b; });
      node.connect(compressor);
      compressor.connect(fadeGain);
      fadeGain.connect(ctx.destination);
      fadeGain.connect(analyser);

      const graph = { ctx, source, inputs, preamp, pitchBus, bands, compressor, fadeGain, analyser };
      audioGraphRef.current = graph;
      ctx.addEventListener("statechange", () => {
        if (ctx.state !== "running" && isPlayingRef.current) ctx.resume().catch(() => {});
      });
      return graph;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    const graph = ensureAudioGraph();
    if (!graph) return;
    const eq = settings.equalizer || DEFAULT_EQ;
    const enabled = !!eq.enabled;
    graph.preamp.gain.value = enabled ? Math.pow(10, (eq.preamp || 0) / 20) : 1;
    graph.bands.forEach((band, i) => { band.gain.value = enabled ? (eq.bands?.[i] ?? 0) : 0; });
  }, [settings.equalizer, ensureAudioGraph]);

  useEffect(() => {
    const graph = ensureAudioGraph();
    if (!graph) return;
    graph.compressor.threshold.value = settings.normalizeVolume ? -24 : 0;
    graph.compressor.ratio.value = settings.normalizeVolume ? 8 : 1;
  }, [settings.normalizeVolume, ensureAudioGraph]);

  // Tempo: pitch tetap terjaga. Dikunci 1x saat Listening Party supaya posisi putar tidak melenceng dari room.
  useEffect(() => {
    const tempo = room ? 1 : Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Number(settings.tempo) || 1));
    [audioRef.current, altAudioRef.current].forEach((a) => {
      if (!a) return;
      a.defaultPlaybackRate = tempo;
      a.playbackRate = tempo;
      a.preservesPitch = true;
      a.mozPreservesPitch = true;
      a.webkitPreservesPitch = true;
    });
  }, [settings.tempo, room]);

  useEffect(() => {
    const graph = ensureAudioGraph();
    if (!graph) return;
    const semis = room ? 0 : Math.min(PITCH_MAX, Math.max(PITCH_MIN, Math.round(Number(settings.pitch) || 0)));
    applyPitchToGraph(graph, semis);
  }, [settings.pitch, room, ensureAudioGraph]);

  const getAnalyser = useCallback(() => {
    const graph = ensureAudioGraph();
    return graph?.analyser || null;
  }, [ensureAudioGraph]);

  const getAudioContext = useCallback(() => ensureAudioGraph()?.ctx || null, [ensureAudioGraph]);

  const setOutputDevice = useCallback(async (dev) => {
    const ctx = ensureAudioGraph()?.ctx;
    const id = dev?.id || "";
    if (ctx && typeof ctx.setSinkId === "function") {
      try { await ctx.setSinkId(id); } catch { return false; }
    } else if (id) {
      return false;
    }
    const next = id ? { id, label: String(dev.label || "") } : null;
    setOutputDeviceState(next);
    try {
      if (next) localStorage.setItem(OUTPUT_DEVICE_KEY, JSON.stringify(next));
      else localStorage.removeItem(OUTPUT_DEVICE_KEY);
    } catch {}
    return true;
  }, [ensureAudioGraph]);

  const autoCurrentTrack = inAuto && autoCursor >= 0 ? (autoList[autoCursor] || null) : null;
  const currentTrack = autoCurrentTrack || ((queueList.length && order.length) ? queueList[order[posInOrder]] : null);
  const currentKey = currentTrack ? currentTrack.id : null;
  const inRoom = !!room;

  useDiscordPresence({ enabled: !!settings.discordPresence, track: currentTrack, isPlaying, audioRef, lyrics: settings.discordPresenceLyrics !== false });

  const defaultDocTitleRef = useRef(typeof document !== "undefined" ? document.title : "");
  useEffect(() => {
    if (typeof document === "undefined") return;
    seoState.playing = !!currentTrack;
    if (!currentTrack) {
      document.title = seoState.title || defaultDocTitleRef.current;
      return;
    }
    const artistName = currentTrack.artist?.name;
    document.title = artistName ? `${currentTrack.title} - ${artistName}` : currentTrack.title;
  }, [currentKey, currentTrack]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!currentTrack) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
      return;
    }
    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title || "",
      artist: currentTrack.artist?.name || "",
      album: currentTrack.album || "",
      artwork: currentTrack.cover
        ? [
            { src: currentTrack.cover, sizes: "96x96", type: "image/jpeg" },
            { src: currentTrack.cover, sizes: "256x256", type: "image/jpeg" },
            { src: currentTrack.cover, sizes: "512x512", type: "image/jpeg" },
          ]
        : [],
    });
  }, [currentKey, currentTrack]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
  }, [isPlaying]);

  useEffect(() => { setVolumeState(settings.volumeDefault ?? 0.7); }, []);
  const currentTrackHasLyrics = true;

  useEffect(() => {
    if (!authUser) { setLiked(new Set()); setPlaylists([]); setFollowedArtists([]); setSavedAlbums([]); return; }
    Api.likes().then((rows) => setLiked(new Set(rows.map((r) => String(r.video_id ?? r.videoId ?? r.id))))).catch(() => {});
    Api.playlists().then(setPlaylists).catch(() => {});
    Api.followedArtists().then((rows) => setFollowedArtists(Array.isArray(rows) ? rows : [])).catch(() => {});
    Api.savedAlbums().then((rows) => setSavedAlbums(Array.isArray(rows) ? rows : [])).catch(() => {});
  }, [authUser]);

  const refreshPlaylists = useCallback(async () => {
    try { const rows = await Api.playlists(); setPlaylists(rows); } catch { }
  }, []);

  const readBufferRatio = useCallback((t, dur) => {
    const audio = audioRef.current;
    if (!audio || !(dur > 0) || !audio.buffered || audio.buffered.length === 0) return 0;
    let end = 0;
    for (let i = 0; i < audio.buffered.length; i++) {
      const s = audio.buffered.start(i);
      const e = audio.buffered.end(i);
      if (t >= s - 0.5 && t <= e + 0.5) end = Math.max(end, e);
      else if (e > end && s <= t + 0.5) end = e;
    }
    if (!end) end = audio.buffered.end(audio.buffered.length - 1);
    return clamp(end / dur, 0, 1);
  }, []);
  const registerProgressEl = useCallback((el, mode = "width") => {
    if (!el) return;
    progressElsRef.current.set(el, mode);
    const audio = audioRef.current;
    if (audio) {
      const dur = audio.duration || 0;
      const t = audio.currentTime || 0;
      if (mode === "buffer") {
        el.style.transform = `scaleX(${readBufferRatio(t, dur)})`;
      } else if (dur > 0) {
        const ratio = clamp(t / dur, 0, 1);
        if (mode === "left") el.style.left = `${ratio * 100}%`;
        else if (mode === "ring") { el.style.strokeDashoffset = String(1 - ratio); el.style.opacity = ratio > 0 ? "1" : "0"; }
        else el.style.transform = `scaleX(${ratio})`;
      }
    }
    return () => progressElsRef.current.delete(el);
  }, [readBufferRatio]);
  const writeProgress = useCallback((t, dur) => {
    const pct = dur > 0 ? clamp(t / dur, 0, 1) * 100 : 0;
    const bufRatio = readBufferRatio(t, dur);
    progressElsRef.current.forEach((mode, el) => {
      if (!el) return;
      if (mode === "left") el.style.left = `${pct}%`;
      else if (mode === "buffer") el.style.transform = `scaleX(${bufRatio})`;
      else if (mode === "ring") { el.style.strokeDashoffset = String(1 - pct / 100); el.style.opacity = pct > 0 ? "1" : "0"; }
      else el.style.transform = `scaleX(${pct / 100})`;
    });
  }, [readBufferRatio]);

  const resolveAudioSrc = useCallback(async (track, { prefetch = false, forceFresh = false, onError = null } = {}) => {
    if (!track) return null;
    if (track.source === "local") {
      if (!track.localUrl) return null;
      return { src: track.localUrl, preview: false, local: true };
    }
    const wantFull = true;
    const fullSrcFor = async (videoId) => {
      try {
        const artistName = (track.artist?.name || (typeof track.artist === "string" ? track.artist : "") || "").trim();
        let src = await Api.getStreamUrl(videoId, {
          prefetch,
          forceFresh,
          title: track.title || "",
          artist: artistName,
        });
        let warm = null;
        try { warm = await Api.warmStream(src); } catch { }
        // Tiket dari cache bisa kadaluarsa/evicted di server atau upstream sempat error sesaat ->
        // langsung minta tiket baru sekali sebelum <audio> menyentuh URL mati.
        if (!forceFresh && warm && warm.ok === false && (warm.status === 403 || warm.status === 404 || warm.status === 410 || warm.status >= 500)) {
          Api.invalidateStreamTicket(videoId);
          src = await Api.getStreamUrl(videoId, {
            prefetch,
            forceFresh: true,
            title: track.title || "",
            artist: artistName,
          });
          try { warm = await Api.warmStream(src); } catch { }
        }
        const format = warm?.ok ? (warm.format || null) : null;
        return { src, preview: false, videoId, format };
      } catch (e) { try { onError?.(e); } catch { } return null; }
    };

    if (wantFull) {
      let videoId = track.videoId;
      if (!videoId) {
        if (resolvedFullCache.current.has(track.id)) {
          videoId = resolvedFullCache.current.get(track.id);
        } else {
          try {
            // resolve dulu (judul+artis+album+durasi); kalau tidak ketemu, pencarian biasa seperti sebelumnya
            const hit = await Api.resolveTrack({ title: track.title, artist: track.artist?.name, album: track.album?.title, duration: track.duration }).catch(() => null);
            videoId = hit?.videoId || null;
            if (!videoId) {
              const q = `${track.title} ${track.artist?.name || ""}`.trim();
              const results = await Api.search(q);
              const best = pickBestAudioMatch(results, track);
              videoId = best?.videoId || results?.[0]?.videoId || null;
            }
            resolvedFullCache.current.set(track.id, videoId);
          } catch { videoId = null; }
        }
      }
      if (videoId) {
        const full = await fullSrcFor(videoId);
        if (full) return full;
      }
    }

    if (track.preview) return { src: track.preview, preview: true };
    if (track.videoId) {
      const full = await fullSrcFor(track.videoId);
      if (full) return full;
    }
    return null;
  }, [settings.audioQuality, settings.audioFormat]);

  const resumeAudioCtx = useCallback(() => {
    const graph = ensureAudioGraph();
    graph?.ctx?.resume?.().catch(() => {});
  }, [ensureAudioGraph]);

  useEffect(() => {
    const unlock = () => {
      resumeAudioCtx();
      const alt = altAudioRef.current;
      if (alt && !alt.getAttribute("src")) {
        try {
          alt.src = SILENT_WAV;
          alt.play().then(() => { alt.pause(); alt.removeAttribute("src"); try { alt.load(); } catch {} })
            .catch(() => { alt.removeAttribute("src"); });
        } catch {}
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [resumeAudioCtx]);

  const mixOn = !!settings.mixEnabled && !inRoom;
  const mixSeconds = clamp(Number(settings.mixSeconds) || 8, 2, 20);
  const mixPreloadLead = getPreferredAudioFormat() === "flac" ? 30 : 8;
  const mixNextPos = posInOrder + 1 < order.length ? posInOrder + 1 : (repeat === "all" && order.length > 1 ? 0 : -1);
  const autoNextTrack = autoList[autoCursor + 1] || null;
  const mixNextTrack = mixNextPos >= 0 ? (queueList[order[mixNextPos]] || null) : autoNextTrack;
  const mixNextAuto = mixNextPos < 0 && !!autoNextTrack;
  const mixPlanned = mixOn && repeat !== "one" && settings.autoplay !== false && !!currentTrack
    && !!mixNextTrack && mixNextTrack.id !== currentTrack.id && clipDuration > mixSeconds * 2 + 2;
  const mixMarkerRatio = mixPlanned ? clamp((clipDuration - mixSeconds) / clipDuration, 0, 1) : null;

  const abortMix = () => {
    const m = mixRef.current;
    m.token += 1;
    m.starting = false;
    m.active = false;
    m.targetId = null; m.nextPos = -1; m.nextAuto = false; m.nextAutoCursor = -1; m.resolved = null;
    const graph = audioGraphRef.current;
    const main = audioRef.current;
    const alt = altAudioRef.current;
    if (graph?.inputs) {
      const now = graph.ctx.currentTime;
      graph.inputs.forEach((inp, el) => {
        inp.gain.gain.cancelScheduledValues(now);
        inp.gain.gain.setValueAtTime(el === main ? 1 : 0, now);
      });
    }
    if (alt) {
      try { alt.pause(); } catch {}
      if (alt.getAttribute("src")) { alt.removeAttribute("src"); try { alt.load(); } catch {} }
      delete alt.dataset.mixFor;
    }
    setIsMixing(false);
  };

  const NEXT_RESOLVED_TTL_MS = 120_000;
  const freshNextResolved = (trackId) => {
    const cached = nextResolvedRef.current;
    if (!cached || cached.id !== trackId) return null;
    if (cached.resolvedAt && Date.now() - cached.resolvedAt > NEXT_RESOLVED_TTL_MS) {
      nextResolvedRef.current = null;
      return null;
    }
    return cached.resolved;
  };

  const preloadMixTarget = () => {
    const alt = altAudioRef.current;
    const resolved = mixNextTrack ? freshNextResolved(mixNextTrack.id) : null;
    if (!alt || !mixNextTrack || !resolved || mixRef.current.active) return;
    if (alt.dataset.mixFor === String(mixNextTrack.id)) return;
    alt.dataset.mixFor = String(mixNextTrack.id);
    alt.src = resolved.src;
    try { alt.load(); } catch {}
  };

  const startMix = async (audio) => {
    const m = mixRef.current;
    if (m.active || m.starting) return;
    const tr = mixNextTrack;
    const nextPos = mixNextPos;
    const nextAuto = mixNextAuto;
    const nextAutoCursor = nextAuto ? autoCursor + 1 : -1;
    const alt = altAudioRef.current;
    const graph = ensureAudioGraph();
    if (!tr || !alt || !graph?.inputs?.has(alt) || !graph.inputs.has(audio)) return;
    m.starting = true;
    const token = ++m.token;
    const keyAtStart = currentKey;
    const stale = () => token !== m.token || audioRef.current !== audio;
    try {
      let resolved = freshNextResolved(tr.id);
      if (!resolved) resolved = await resolveAudioSrc(tr);
      if (!resolved || stale()) throw new Error("mix-unavailable");
      const inA = graph.inputs.get(audio);
      const inB = graph.inputs.get(alt);
      const t0 = graph.ctx.currentTime;
      inB.gain.gain.cancelScheduledValues(t0);
      inB.gain.gain.setValueAtTime(0, t0);
      if (alt.dataset.mixFor !== String(tr.id) || !alt.getAttribute("src")) {
        alt.src = resolved.src;
        alt.dataset.mixFor = String(tr.id);
      }
      try { alt.currentTime = 0; } catch {}
      alt.volume = audio.volume;
      resumeAudioCtx();
      await Promise.race([alt.play(), new Promise((_, rej) => setTimeout(() => rej(new Error("mix-timeout")), 12000))]);
      if (stale()) throw new Error("mix-stale");
      const remaining = audio.duration - audio.currentTime;
      if (!isFinite(remaining) || remaining < 1) throw new Error("mix-late");
      const now = graph.ctx.currentTime;
      inA.gain.gain.cancelScheduledValues(now);
      inA.gain.gain.setValueAtTime(1, now);
      inA.gain.gain.setValueCurveAtTime(MIX_CURVE_OUT, now, remaining);
      inB.gain.gain.cancelScheduledValues(now);
      inB.gain.gain.setValueAtTime(0, now);
      inB.gain.gain.setValueCurveAtTime(MIX_CURVE_IN, now, remaining);
      m.active = true;
      m.starting = false;
      m.targetId = tr.id;
      m.nextPos = nextPos;
      m.nextAuto = nextAuto;
      m.nextAutoCursor = nextAutoCursor;
      m.resolved = resolved;
      setIsMixing(true);
    } catch {
      if (token === m.token) { abortMix(); mixBlockedKeyRef.current = keyAtStart; }
    }
  };

  const finalizeMix = () => {
    const m = mixRef.current;
    if (!m.active) return;
    const A = audioRef.current;
    const B = altAudioRef.current;
    const graph = audioGraphRef.current;
    const { targetId, nextPos, nextAuto, nextAutoCursor, resolved } = m;
    m.token += 1;
    m.active = false; m.starting = false;
    m.targetId = null; m.nextPos = -1; m.nextAuto = false; m.nextAutoCursor = -1; m.resolved = null;
    audioRef.current = B;
    altAudioRef.current = A;
    skipLoadKeyRef.current = targetId;
    handoffRef.current = resolved;
    if (graph?.inputs) {
      const now = graph.ctx.currentTime;
      const inA = graph.inputs.get(A);
      const inB = graph.inputs.get(B);
      inB.gain.gain.cancelScheduledValues(now); inB.gain.gain.setValueAtTime(1, now);
      inA.gain.gain.cancelScheduledValues(now); inA.gain.gain.setValueAtTime(0, now);
    }
    try { A.pause(); } catch {}
    A.removeAttribute("src");
    try { A.load(); } catch {}
    delete A.dataset.mixFor;
    B.volume = muted ? 0 : volume;
    const d = B.duration;
    setCurrentTime(B.currentTime);
    if (isFinite(d) && d > 0) { setClipDuration(d); writeProgress(B.currentTime, d); }
    setLoadingAudio(false);
    setIsMixing(false);
    if (nextAuto && nextAutoCursor >= 0) {
      setAutoCursor(nextAutoCursor);
      setInAuto(true);
      recordHistory(autoListRef.current[nextAutoCursor]);
    } else {
      setPosInOrder(nextPos);
    }
  };

  const mixTick = (audio) => {
    if (!mixOn) return;
    const m = mixRef.current;
    const dur = audio.duration;
    if (!isFinite(dur) || dur <= 0) return;
    const remaining = dur - audio.currentTime;
    if (m.active) { if (remaining <= 0.12) finalizeMix(); return; }
    if (m.starting || !mixPlanned || audio.paused) return;
    if (mixBlockedKeyRef.current === currentKey) {
      if (remaining > mixSeconds + 1.5) mixBlockedKeyRef.current = null;
      return;
    }
    if (remaining <= mixSeconds + mixPreloadLead && remaining > 0) preloadMixTarget();
    if (remaining <= mixSeconds && remaining > 1.2) startMix(audio);
  };

  /* ---------- Error pemutaran ----------
   * failPlayback  : tandai lagu gagal (final) -> UI menampilkan penyebab + tombol coba lagi / lewati / laporkan.
   * startPlay     : audio.play() yang menangani penolakan dengan benar (bukan ditelan diam-diam).
   * retryPlayback : muat ulang lagu yang sama dengan tiket stream baru. */
  const failPlayback = useCallback((track, info) => {
    if (!track) return;
    const err = buildPlaybackError({ track, ...info });
    const wasPlaying = isPlayingRef.current;
    playbackErrorRef.current = err;
    setPlaybackError(err);
    setLoadingAudio(false);
    if (!inRoom) {
      autoResumeOnOnlineRef.current = !!(wasPlaying && ["offline", "network", "timeout", "server"].includes(err.kind));
      setIsPlaying(false);
    }
    try { audioRef.current?.pause(); } catch {}
    const msg = describePlaybackError(err, settings.language);
    pushToast(`${msg.title}: "${track.title}"`);
    // Laporan otomatis ke dev: hanya kegagalan yang kemungkinan bug (bukan offline / rate limit / koneksi user),
    // dedupe per lagu+kode, dibatasi 8 per sesi, dan bisa dimatikan lewat settings.reportPlaybackErrors = false.
    const botherDev = !["offline", "ratelimit", "network", "auth"].includes(err.kind);
    if (botherDev && settings.reportPlaybackErrors !== false && !reportUnsupportedRef.current
      && reportedRef.current.size < 8 && !reportedRef.current.has(reportKey(err))) {
      reportedRef.current.add(reportKey(err));
      const payload = buildReportPayload(err, track, {
        auto: true, src: audioRef.current?.currentSrc, quality: settings.audioQuality,
        format: getPreferredAudioFormat(), inRoom, lang: settings.language,
      });
      Api.reportPlaybackError(payload).catch((e) => {
        if (e?.status === 404 || e?.status === 405) reportUnsupportedRef.current = true;
      });
    }
  }, [inRoom, pushToast, settings.language, settings.audioQuality, settings.reportPlaybackErrors]);

  const startPlay = useCallback((audio, track) => {
    if (!audio) return;
    let p;
    try { p = audio.play(); } catch (e) { p = Promise.reject(e); }
    if (!p || typeof p.catch !== "function") return;
    p.catch((e) => {
      if (audio !== audioRef.current) return;
      if (e?.name === "AbortError") return; // play() terpotong oleh pause()/ganti sumber: wajar
      if (e?.name === "NotAllowedError") { if (!inRoom) setIsPlaying(false); return; } // browser memblokir autoplay: tombol kembali ke "play"
      if (recoveringRef.current) return; // sedang ditangani recoverPlayback
      // Browser sering menolak play() dengan NotSupportedError saat tiket stream basi atau server
      // sempat membalas 404/502/503 pada hit pertama — arahkan ke auto-retry dulu, jangan langsung gagal.
      if (!inRoom && (e?.name === "NotSupportedError" || audio.error) && recoverPlaybackRef.current) {
        recoverPlaybackRef.current("media", audio.error || { code: 4, message: e?.message || "" });
        return;
      }
      failPlayback(track, { stage: "play", message: e?.message || "", name: e?.name || "" });
    });
  }, [failPlayback, inRoom]);

  const retryPlayback = useCallback(() => {
    if (!currentTrack) return;
    retryCountRef.current = 0;
    forceFreshRef.current = true;
    autoResumeOnOnlineRef.current = false;
    playbackErrorRef.current = null;
    setPlaybackError(null);
    if (!inRoom) setIsPlaying(true);
    setLoadNonce((n) => n + 1);
  }, [currentTrack, inRoom]);
  retryPlaybackRef.current = retryPlayback;

  const reportPlaybackError = useCallback(async () => {
    const err = playbackErrorRef.current;
    if (!err || !currentTrack) return { ok: false };
    const en = settings.language === "en";
    const payload = buildReportPayload(err, currentTrack, {
      auto: false, src: audioRef.current?.currentSrc, quality: settings.audioQuality,
      format: getPreferredAudioFormat(), audioFormat: audioFormat && audioFormat !== "unavailable" ? audioFormat.label : null,
      inRoom, mix: !!settings.mixEnabled, lang: settings.language,
    });
    try {
      await Api.reportPlaybackError(payload);
      reportedRef.current.add(reportKey(err));
      pushToast(en ? "Report sent to the dev. Thank you!" : "Laporan terkirim ke dev. Makasih ya!");
      return { ok: true };
    } catch {
      // Endpoint belum ada / server mati: jangan buang laporannya, salin supaya bisa ditempel ke dev.
      try {
        await navigator.clipboard.writeText(reportToText(payload));
        pushToast(en ? "Couldn\u2019t reach the server. Error details copied \u2014 send them to the dev." : "Server tidak terjangkau. Detail error disalin \u2014 kirim ke dev ya.");
        return { ok: true, copied: true };
      } catch {
        pushToast(en ? "Couldn\u2019t send the report" : "Gagal mengirim laporan");
        return { ok: false };
      }
    }
  }, [currentTrack, settings.language, settings.audioQuality, settings.mixEnabled, audioFormat, inRoom, pushToast]);

  useEffect(() => {
    mixTickRef.current = mixTick;
    abortMixRef.current = abortMix;
    finalizeMixRef.current = finalizeMix;
  });
  useEffect(() => { if (!mixOn) abortMixRef.current?.(); }, [mixOn]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    loadEpochRef.current += 1;
    recoveringRef.current = false;
    autoResumeOnOnlineRef.current = false;
    loadStartedAtRef.current = Date.now();
    lastProgressSampleRef.current = { time: 0, at: Date.now(), epoch: loadEpochRef.current };
    if (!currentTrack) {
      abortMixRef.current?.(); audio.pause(); audio.removeAttribute("src"); setAudioFormat(null);
      srcReadyRef.current = false; srcAssignedAtRef.current = 0; playbackErrorRef.current = null; setPlaybackError(null); setClipDuration(0);
      return;
    }
    let cancelled = false;
    const handoff = skipLoadKeyRef.current != null && skipLoadKeyRef.current === currentTrack.id ? handoffRef.current : null;
    skipLoadKeyRef.current = null;
    handoffRef.current = null;
    const forceFresh = forceFreshRef.current;
    forceFreshRef.current = false;
    if (!handoff) {
      abortMixRef.current?.();
      // Lagu lama dihentikan SEKARANG, sebelum sumber lagu baru ketemu. Dulu audio lama dibiarkan menempel:
      // begitu isPlaying jadi true (mis. pause -> pilih lagu lain) lagu lama terputar lagi sebentar, atau sampai
      // habis kalau pencarian sumbernya lambat, lalu "ended" memicu lompat ke lagu berikutnya.
      srcReadyRef.current = false;
      try { audio.pause(); } catch {}
      if (audio.getAttribute("src")) { audio.removeAttribute("src"); try { audio.load(); } catch {} }
      setClipDuration(0);
      setCurrentTime(0);
      writeProgress(0, 0);
      playbackErrorRef.current = null;
      setPlaybackError(null);
      setLoadingAudio(true);
    }
    let resolveErr = null;
    (handoff ? Promise.resolve(handoff) : resolveAudioSrc(currentTrack, { forceFresh, onError: (e) => { resolveErr = e; } })).then((resolved) => {
      if (cancelled) return;
      if (!resolved) {
        failPlayback(currentTrack, {
          stage: "resolve", httpStatus: resolveErr?.status || 0, message: resolveErr?.message || "", name: resolveErr?.name || "",
        });
        return;
      }
      setIsPreviewClip(resolved.preview);
      const isNewSrc = !handoff && audio.src !== resolved.src;
      if (isNewSrc) {
        audio.src = resolved.src;
        srcAssignedAtRef.current = Date.now();
      } else if (handoff) {
        srcAssignedAtRef.current = Date.now();
      }
      srcReadyRef.current = true;
      lastProgressSampleRef.current = { time: audio.currentTime || 0, at: Date.now(), epoch: loadEpochRef.current };
      if (pendingResumeTimeRef.current > 0 && audio.readyState >= 1) {
        audio.currentTime = pendingResumeTimeRef.current;
        pendingResumeTimeRef.current = 0;
      }
      setAudioFormat(null);
      if (resolved.local) {
        const ext = (currentTrack.fileExt || "").toUpperCase();
        setAudioFormat(ext ? { label: ext, mimeType: `audio/${currentTrack.fileExt}`, codec: ext.toLowerCase(), container: ext } : "unavailable");
      } else if (resolved.preview) {
        setAudioFormat({ label: "MP3", mimeType: "audio/mpeg", codec: "mp3", container: "MP3" });
      } else if (resolved.videoId) {
        // Label = format yang BENAR-BENAR tersaji (bukan preferensi user). Kalau server tidak
        // memberi tahu, intip header stream-nya; kalau tetap tidak bisa, jangan menebak.
        const keys = qualityKeys(currentTrack, resolved.videoId);
        const applyServed = (fmt) => {
          setAudioFormat(fmt);
          const aq = getPreferredAppleQuality();
          const aqIsLossless = !aq || /alac|lossless|flac/i.test(aq);
          if (fmt.codec === "flac" && aqIsLossless) {
            confirmLossless(resolved.videoId, keys); // simpan badge hanya kalau terbukti lossless
          } else if (fmt.codec !== "flac" && getPreferredAudioFormat() === "flac") {
            forgetQuality(keys); // minta lossless tapi dapat fallback: cabut badge lama
          }
        };
        const fromServed = audioFormatFromServed(resolved.format);
        if (fromServed) {
          applyServed(fromServed);
        } else {
          detectAudioFormat(resolved.src)
            .then((det) => {
              if (cancelled) return;
              if (!det || !det.codec || det.codec === "unknown") { setAudioFormat("unavailable"); return; }
              applyServed({ label: det.label, mimeType: det.mimeType, codec: det.codec, container: det.container });
            })
            .catch(() => { if (!cancelled) setAudioFormat("unavailable"); });
        }
      } else {
        setAudioFormat("unavailable");
      }
      audio.volume = muted ? 0 : volume;
      wasFadedOutRef.current = false;
      const graph = ensureAudioGraph();
      if (graph && settings.crossfadeSeconds > 0 && !inRoom && !mixOn && !handoff) {
        graph.fadeGain.gain.cancelScheduledValues(graph.ctx.currentTime);
        graph.fadeGain.gain.setValueAtTime(0, graph.ctx.currentTime);
        graph.fadeGain.gain.linearRampToValueAtTime(1, graph.ctx.currentTime + settings.crossfadeSeconds);
      } else if (graph) {
        graph.fadeGain.gain.cancelScheduledValues(graph.ctx.currentTime);
        graph.fadeGain.gain.setValueAtTime(1, graph.ctx.currentTime);
      }

      // Baca isPlayingRef (bukan closure): user bisa pause/play saat sumber masih dicari.
      let shouldPlay = isPlayingRef.current;
      if (inRoom) {
        const sync = roomSyncRef.current;
        if (sync) {
          if (sync.hardSeek || isNewSrc) audio.currentTime = sync.position || 0;
          shouldPlay = isPlayingRef.current && sync.allowAutoplay;
        }
      }
      if (shouldPlay) { resumeAudioCtx(); startPlay(audio, currentTrack); }
    });
    return () => { cancelled = true; };
  }, [currentKey, loadNonce]);

  useEffect(() => {
    if (!inRoom) return;
    const sync = roomSyncRef.current;
    const audio = audioRef.current;
    if (!sync || !audio || !currentTrack) return;
    const drift = Math.abs((audio.currentTime || 0) - (sync.position || 0));
    if (sync.hardSeek || drift > 1.5) audio.currentTime = sync.position || 0;
  }, [roomSyncTick, inRoom]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !currentTrack) return;
    if (isPlaying) {
      lastProgressSampleRef.current = { time: audio.currentTime || 0, at: Date.now(), epoch: loadEpochRef.current };
      // Sumber lagu aktif belum siap: kalau menggantung terlalu lama (mis. habis tidur semalaman), muat ulang.
      if (!srcReadyRef.current) {
        if (!inRoom && loadStartedAtRef.current > 0 && Date.now() - loadStartedAtRef.current > 20_000) {
          loadStartedAtRef.current = Date.now();
          forceFreshRef.current = true;
          setLoadNonce((n) => n + 1);
        }
        return;
      }
      // Kalau sumber sudah lama menganggur (mis. ditinggal tidur/pause berjam-jam) dan belum terbuffer,
      // langsung perbarui tiket stream supaya tidak nyangkut di 0:00.
      if (!inRoom && audio.readyState < 2 && srcAssignedAtRef.current > 0 && Date.now() - srcAssignedAtRef.current > 180_000 && recoverPlaybackRef.current) {
        recoverPlaybackRef.current("stall");
        return;
      }
      resumeAudioCtx(); startPlay(audio, currentTrack);
    } else {
      if (mixRef.current.active || mixRef.current.starting) abortMixRef.current?.();
      audio.pause();
    }
  }, [isPlaying]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = muted ? 0 : volume;
    const alt = altAudioRef.current;
    if (alt) alt.volume = muted ? 0 : volume;
  }, [volume, muted]);

  isPlayingRef.current = isPlaying;
  inRoomRef.current = inRoom;
  useEffect(() => { retryCountRef.current = 0; }, [currentKey]);

  // Siapkan sampul (gambar besar yang sudah di-decode + warna latar) untuk layar Now Playing penuh begitu lagu
  // MULAI diputar, bukan saat layar itu dibuka, supaya tidak ada loading thumbnail. Lagu berikutnya ikut disiapkan.
  const nextCoverSrc = mixNextTrack?.cover || null;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const px = window.matchMedia("(max-width:860px)").matches ? 320 : 520; // sama dengan ukuran cover di NPX mobile / NowPlayingDesktop
    const covers = [currentTrack?.cover, nextCoverSrc].filter(Boolean);
    if (!covers.length) return undefined;
    const run = () => covers.forEach((c) => { prepareCover(c, px); });
    run();
    if (settings.animatedArtwork && !settings.reducedMotion && currentTrack?.title) {
      prefetchAnimatedArtwork(currentTrack.title, currentTrack.artist?.name);
    }
    return undefined;
  }, [currentTrack?.cover, currentTrack?.id, nextCoverSrc, settings.animatedArtwork, settings.reducedMotion]);

  useEffect(() => {
    if (!currentTrack || inRoom || repeat === "one") return;
    const queueNext = posInOrder + 1;
    const nextTrack = queueNext < order.length
      ? queueList[order[queueNext]]
      : (settings.autoplay !== false ? (autoList[autoCursor + 1] || null) : null);
    if (!nextTrack) return;
    let cancelled = false;
    const skipBody = getPreferredAudioFormat() === "flac";
    resolveAudioSrc(nextTrack, { prefetch: true }).then((resolved) => {
      if (cancelled || !resolved) return;
      nextResolvedRef.current = { id: nextTrack.id, resolved, resolvedAt: Date.now() };
      if (skipBody) return;
      const pre = preloadAudioRef.current;
      if (pre && pre.src !== resolved.src) {
        pre.src = resolved.src;
        try { pre.load(); } catch { }
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [currentKey, posInOrder, order, queueList, inRoom, repeat, resolveAudioSrc, autoList, autoCursor, settings.autoplay]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const syncDuration = () => {
      const d = audio.duration;
      if (isFinite(d) && d > 0) setClipDuration(d);
      if (pendingResumeTimeRef.current > 0 && audio.readyState >= 1) {
        const target = isFinite(d) && d > 0
          ? Math.min(pendingResumeTimeRef.current, Math.max(0, d - 0.5))
          : pendingResumeTimeRef.current;
        pendingResumeTimeRef.current = 0;
        try { audio.currentTime = target; } catch {}
      }
    };
    const onTimeUpdate = () => {
      const cur = audio.currentTime || 0;
      const sample = lastProgressSampleRef.current;
      if (sample.epoch !== loadEpochRef.current || Math.abs(cur - sample.time) > 0.05) {
        lastProgressSampleRef.current = { time: cur, at: Date.now(), epoch: loadEpochRef.current };
      }
      setCurrentTime(audio.currentTime);
      writeProgress(audio.currentTime, audio.duration || clipDuration);
      const cf = mixOn ? 0 : (settings.crossfadeSeconds || 0);
      if (cf > 0 && !inRoom && repeat !== "one" && !wasFadedOutRef.current) {
        const dur = audio.duration || clipDuration;
        if (isFinite(dur) && dur > 0 && dur - audio.currentTime <= cf) {
          const graph = audioGraphRef.current;
          if (graph) {
            wasFadedOutRef.current = true;
            graph.fadeGain.gain.cancelScheduledValues(graph.ctx.currentTime);
            graph.fadeGain.gain.setValueAtTime(graph.fadeGain.gain.value, graph.ctx.currentTime);
            graph.fadeGain.gain.linearRampToValueAtTime(0.001, graph.ctx.currentTime + Math.max(0.05, dur - audio.currentTime));
          }
        }
      }
      mixTickRef.current?.(audio);
    };
    const onSeeking = () => {
      const m = mixRef.current;
      if (m.active || m.starting) { abortMixRef.current?.(); mixBlockedKeyRef.current = currentKey; }
    };
    const onEnded = () => {
      if (!srcReadyRef.current) return; // "ended" dari sumber lama yang sudah dilepas: jangan loncat ke lagu berikutnya
      if (inRoom) { roomTrackEndedRef.current?.(); return; }
      if (mixRef.current.active) { finalizeMixRef.current?.(); return; }
      if (mixRef.current.starting) abortMixRef.current?.();
      if (repeat === "one") { audio.currentTime = 0; audio.play().catch(() => {}); return; }
      if (settings.autoplay === false) { setIsPlaying(false); pushToast(t("toastAutoplayOff")); return; }
      nextRef.current(true);
    };
    let stalledTimer = null;
    const clearStalledTimer = () => { if (stalledTimer) { clearTimeout(stalledTimer); stalledTimer = null; } };

    // stage: "media" (elemen <audio> error) | "stall" (macet buffering) | "quality" (ganti kualitas Apple).
    // Setelah 3x percobaan ulang gagal, error dinyatakan final -> user melihat penyebabnya.
    const recoverPlayback = async (stage = "stall", mediaError = null, opts = {}) => {
      const isQualitySwitch = stage === "quality";
      if (recoveringRef.current && !isQualitySwitch) return;
      if (!currentTrack || (!srcReadyRef.current && !isQualitySwitch)) return;
      const failInfo = { stage, mediaCode: mediaError?.code || 0, message: mediaError?.message || "", attempts: retryCountRef.current };
      if (inRoom) { if (stage === "media") failPlayback(currentTrack, failInfo); return; } // di room tidak ada retry otomatis
      if (opts.resetRetries) retryCountRef.current = 0;
      if (!isQualitySwitch && retryCountRef.current >= 3) { failPlayback(currentTrack, failInfo); return; }
      if (isQualitySwitch && (mixRef.current.active || mixRef.current.starting)) abortMixRef.current?.();
      const epoch = loadEpochRef.current;
      const resumeAt = audio.currentTime || 0;
      recoveringRef.current = true;
      if (!isQualitySwitch) retryCountRef.current += 1;
      const attempt = retryCountRef.current;
      setLoadingAudio(true);
      let resolveErr = null;
      try {
        if (currentTrack.videoId) Api.invalidateStreamTicket(currentTrack.videoId);
        const cachedVid = resolvedFullCache.current.get(currentTrack.id);
        if (cachedVid) Api.invalidateStreamTicket(cachedVid);
        if (nextResolvedRef.current?.id === currentTrack.id) nextResolvedRef.current = null;
        if (!opts.immediate) {
          // Jeda singkat bertahap supaya server sempat menyelesaikan transcode/upstream recovery.
          const backoffMs = attempt === 1 ? 350 : attempt === 2 ? 900 : 1600;
          await new Promise((r) => setTimeout(r, backoffMs));
          if (epoch !== loadEpochRef.current) return; // lagu sudah ganti selagi menunggu
        }
        const resolved = await resolveAudioSrc(currentTrack, { forceFresh: true, onError: (e) => { resolveErr = e; } });
        if (epoch !== loadEpochRef.current) return; // lagu sudah ganti selagi menunggu
        if (!resolved) {
          failPlayback(currentTrack, {
            stage: "resolve", httpStatus: resolveErr?.status || 0, message: resolveErr?.message || "",
            name: resolveErr?.name || "", attempts: retryCountRef.current,
          });
          return;
        }
        if (opts.appleEntry) {
          setAudioFormat(audioFormatFromAppleQuality(opts.appleEntry));
        } else if (getPreferredAppleQuality()) {
          setAudioFormat(audioFormatFromServed(resolved.format) || { label: "FLAC", mimeType: "audio/flac", codec: "flac", container: "FLAC" });
        } else if (resolved.format) {
          const served = audioFormatFromServed(resolved.format);
          if (served) setAudioFormat(served);
        }
        if (resumeAt > 0.5) pendingResumeTimeRef.current = resumeAt;
        audio.src = resolved.src;
        srcReadyRef.current = true;
        srcAssignedAtRef.current = Date.now();
        lastProgressSampleRef.current = { time: resumeAt > 0.5 ? resumeAt : 0, at: Date.now(), epoch };
        try { audio.load(); } catch {}
        if (epoch === loadEpochRef.current) recoveringRef.current = false;
        if (isPlayingRef.current) {
          resumeAudioCtx();
          startPlay(audio, currentTrack);
        } else {
          setLoadingAudio(false);
        }
      } catch {
        setLoadingAudio(false);
      } finally {
        if (epoch === loadEpochRef.current) recoveringRef.current = false;
        if (isQualitySwitch) setSwitchingQualityId(null);
      }
    };
    recoverPlaybackRef.current = recoverPlayback;
    const onError = () => {
      if (!srcReadyRef.current) return; // error dari sumber lama yang sedang dilepas
      recoverPlayback("media", audio.error);
    };
    // "stalled"/"waiting" juga muncul saat buffer masih cukup atau saat seek. Hanya muat ulang kalau
    // memang sedang diputar, posisi tidak maju, dan data belum cukup; kalau tidak, muat ulang justru bikin putus-putus.
    const recoverIfStuck = (stage, startedAt) => {
      if (!isPlayingRef.current || audio.paused) return;
      if (audio.readyState >= 3 || audio.currentTime > startedAt + 0.3) return;
      recoverPlayback(stage);
    };
    const onStalled = () => {
      clearStalledTimer();
      const at = audio.currentTime;
      stalledTimer = setTimeout(() => recoverIfStuck("stall", at), 6000);
    };
    const clearErrorIfAny = () => {
      if (playbackErrorRef.current) { playbackErrorRef.current = null; setPlaybackError(null); }
    };
    const onProgress = () => {
      writeProgress(audio.currentTime || 0, audio.duration || clipDuration);
    };
    const onCanPlay = () => {
      setLoadingAudio(false);
      retryCountRef.current = 0;
      clearStalledTimer();
      lastProgressSampleRef.current = { time: audio.currentTime || 0, at: Date.now(), epoch: loadEpochRef.current };
      onProgress();
    };
    const onPlaying = () => {
      setLoadingAudio(false);
      retryCountRef.current = 0;
      clearStalledTimer();
      clearErrorIfAny();
      lastProgressSampleRef.current = { time: audio.currentTime || 0, at: Date.now(), epoch: loadEpochRef.current };
    };
    const onWaiting = () => {
      setLoadingAudio(true);
      clearStalledTimer();
      const at = audio.currentTime;
      stalledTimer = setTimeout(() => recoverIfStuck("stall", at), 8000);
    };
    audio.addEventListener("loadedmetadata", syncDuration);
    audio.addEventListener("durationchange", syncDuration);
    audio.addEventListener("progress", onProgress);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("seeking", onSeeking);
    audio.addEventListener("error", onError);
    audio.addEventListener("stalled", onStalled);
    audio.addEventListener("canplay", onCanPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("waiting", onWaiting);
    return () => {
      clearStalledTimer();
      audio.removeEventListener("loadedmetadata", syncDuration);
      audio.removeEventListener("durationchange", syncDuration);
      audio.removeEventListener("progress", onProgress);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("seeking", onSeeking);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("stalled", onStalled);
      audio.removeEventListener("canplay", onCanPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("waiting", onWaiting);
    };
  }, [repeat, inRoom, mixOn, writeProgress, settings.crossfadeSeconds, settings.autoplay, pushToast, t, clipDuration, currentTrack, resolveAudioSrc, resumeAudioCtx, failPlayback, startPlay]);

  useEffect(() => {
    const onVisible = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (document.visibilityState !== "visible") return;
      resumeAudioCtx();
      setCurrentTime(audio.currentTime);
      writeProgress(audio.currentTime, audio.duration || clipDuration);
      if (isFinite(audio.duration) && audio.duration > 0) setClipDuration(audio.duration);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [writeProgress, clipDuration, resumeAudioCtx]);

  useEffect(() => {
    if (!audioRef.current) return undefined;
    const watchdog = (evt) => {
      const audio = audioRef.current;
      if (!audio) return;
      const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
      // Koneksi kembali atau tab baru bangun setelah gagal jaringan/timeout semalaman -> lanjut otomatis.
      if (isOnline && autoResumeOnOnlineRef.current && playbackErrorRef.current && !inRoomRef.current) {
        if (evt?.type === "online" || document.visibilityState === "visible") {
          autoResumeOnOnlineRef.current = false;
          retryPlaybackRef.current?.();
          return;
        }
      }
      if (!isPlayingRef.current) return;
      const graph = audioGraphRef.current;
      if (graph?.ctx && graph.ctx.state !== "running") graph.ctx.resume().catch(() => {});

      // 1. resolveAudioSrc menggantung terlalu lama (mis. soket mati semalaman) -> muat ulang dengan tiket baru.
      if (!srcReadyRef.current) {
        if (!playbackErrorRef.current && !recoveringRef.current && !inRoomRef.current
          && loadStartedAtRef.current > 0 && Date.now() - loadStartedAtRef.current > 25_000) {
          loadStartedAtRef.current = Date.now();
          forceFreshRef.current = true;
          setLoadNonce((n) => n + 1);
        }
        return;
      }
      if (playbackErrorRef.current || recoveringRef.current) return;

      // 2. Event "ended" terlewat saat laptop/tab tidur -> lanjut ke lagu berikutnya.
      const dur = audio.duration;
      if (audio.ended || (isFinite(dur) && dur > 1 && audio.currentTime >= dur - 0.15 && audio.paused)) {
        if (!inRoomRef.current) nextRef.current?.(true);
        return;
      }

      // 3. Elemen <audio> menyimpan error diam-diam -> langsung recovery.
      if (audio.error) {
        recoverPlaybackRef.current?.("media", audio.error);
        return;
      }

      // 4. <audio> berhenti/pause sendiri (tab sleep / tiket basi) padahal isPlaying = true.
      if (audio.paused) {
        if (!inRoomRef.current && audio.readyState < 2 && srcAssignedAtRef.current > 0 && Date.now() - srcAssignedAtRef.current > 180_000) {
          recoverPlaybackRef.current?.("stall");
          return;
        }
        audio.play().catch((e) => {
          if (audio !== audioRef.current || !isPlayingRef.current || recoveringRef.current) return;
          if (e?.name === "AbortError" || e?.name === "NotAllowedError") return;
          if (!inRoomRef.current && (e?.name === "NotSupportedError" || audio.error)) {
            recoverPlaybackRef.current?.("media", audio.error || { code: 4, message: e?.message || "" });
          }
        });
        return;
      }

      // 5. Zombie state: !audio.paused tapi currentTime tidak bergerak >= 12 detik (sering nyangkut di 0:00 tanpa error).
      const now = Date.now();
      const cur = audio.currentTime || 0;
      const sample = lastProgressSampleRef.current;
      if (sample.epoch !== loadEpochRef.current || Math.abs(cur - sample.time) > 0.1) {
        lastProgressSampleRef.current = { time: cur, at: now, epoch: loadEpochRef.current };
        return;
      }
      const isWakeEvt = evt && (evt.type === "visibilitychange" || evt.type === "focus" || evt.type === "pageshow");
      const unbuffered = audio.readyState < 2 || !isFinite(dur) || dur <= 0;
      if (isWakeEvt && !unbuffered) {
        // Baru bangun dari sleep & buffer masih ada: beri 1 siklus (4 dtk) untuk jalan normal sebelum recovery.
        lastProgressSampleRef.current = { time: cur, at: now - 8_000, epoch: loadEpochRef.current };
        return;
      }
      if (!inRoomRef.current && (now - sample.at >= 12_000 || (isWakeEvt && unbuffered && now - sample.at >= 5_000))) {
        lastProgressSampleRef.current = { time: cur, at: now, epoch: loadEpochRef.current };
        recoverPlaybackRef.current?.("stall");
      }
    };
    const id = setInterval(() => watchdog(), 4000);
    document.addEventListener("visibilitychange", watchdog);
    window.addEventListener("focus", watchdog);
    window.addEventListener("pageshow", watchdog);
    window.addEventListener("online", watchdog);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", watchdog);
      window.removeEventListener("focus", watchdog);
      window.removeEventListener("pageshow", watchdog);
      window.removeEventListener("online", watchdog);
    };
  }, []);

  useEffect(() => {
    let raf;
    function tick() {
      const audio = audioRef.current;
      if (audio && !audio.paused) writeProgress(audio.currentTime, audio.duration || clipDuration);
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [writeProgress, clipDuration]);

  const scanLocalFiles = useCallback(async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => {
      if (f.type && f.type.startsWith("audio/")) return true;
      return LOCAL_AUDIO_EXT_RE.test(f.name);
    });
    if (!files.length) {
      pushToast(t("toastNoAudioFilesFound", "No audio files found in that folder."));
      return;
    }
    setLocalScan({ scanning: true, checked: 0, total: files.length, found: 0 });
    const results = [];
    const deviceLabel = settings.language === "id" ? "Perangkat saya" : "My device";
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const url = URL.createObjectURL(file);
      const duration = await probeLocalAudioDuration(url);
      if (duration && duration >= LOCAL_MIN_DURATION_SECONDS) {
        localObjectUrlsRef.current.push(url);
        const ext = localExtOf(file.name);
        const nameNoExt = file.name.replace(/\.[a-z0-9]+$/i, "");
        results.push({
          id: `local-${file.name}-${file.size}-${file.lastModified}`,
          title: nameNoExt || file.name,
          artist: { name: deviceLabel },
          cover: null,
          duration,
          localUrl: url,
          fileExt: ext,
          source: "local",
        });
      } else {
        URL.revokeObjectURL(url);
      }
      setLocalScan((s) => ({ ...s, checked: i + 1, found: results.length }));
    }
    setLocalTracks((prev) => {
      const knownIds = new Set(prev.map((tr) => tr.id));
      return [...prev, ...results.filter((r) => !knownIds.has(r.id))];
    });
    setLocalScan((s) => ({ ...s, scanning: false }));
    pushToast(settings.language === "id"
      ? `${results.length} lagu ditemukan (di atas 1 menit)`
      : `${results.length} ${results.length === 1 ? "song" : "songs"} found (over 1 minute)`);
  }, [pushToast, t, settings.language]);

  const clearLocalLibrary = useCallback(() => {
    localObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    localObjectUrlsRef.current = [];
    setLocalTracks([]);
    setLocalScan({ scanning: false, checked: 0, total: 0, found: 0 });
  }, []);

  const buildOrder = useCallback((len, startIndex, shuf) => {
    const idxs = Array.from({ length: len }, (_, i) => i);
    if (!shuf) return idxs;
    const rest = idxs.filter((i) => i !== startIndex);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    return [startIndex, ...rest];
  }, []);

  const playList = useCallback((rawList, startIndex = 0, source = null, shuffleOverride = null) => {
    resumeAudioCtx();
    const list = rawList.map(normalizeTrack).filter(Boolean);
    if (!list.length) return;
    if (inRoom) {
      const baseIndex = room.queue?.length || 0;
      const safeStart = clamp(startIndex, 0, list.length - 1);
      list.forEach((t) => socketRef.current?.emit("queue-add", { roomId: room.id, song: t }));
      socketRef.current?.emit("playback-control", { roomId: room.id, action: "select", payload: { index: baseIndex + safeStart } });
      return;
    }
    const effectiveShuffle = shuffleOverride !== null ? shuffleOverride : shuffle;
    const safeStart = clamp(startIndex, 0, list.length - 1);
    setQueueList(list);
    setOrder(buildOrder(list.length, safeStart, effectiveShuffle));

    setPosInOrder(effectiveShuffle ? 0 : safeStart);
    setIsPlaying(true);
    setPlaySource(source);
    setAutoSeedPin(list[list.length - 1] || null);
    setAutoList([]); setAutoCursor(-1); setInAuto(false); autoSeedKeyRef.current = null;
    if (shuffleOverride !== null && shuffleOverride !== shuffle) setShuffle(shuffleOverride);
    if (authUser && settings.historyEnabled !== false) {
      const t = list[clamp(startIndex, 0, list.length - 1)];
      Api.addHistory(t.videoId || t.id, { title: t.title, artistName: t.artist?.name || null, artists: trackArtists(t), thumbnail: t.cover, albumId: t.album?.id || null, albumTitle: t.album?.title || null, duration: t.duration, explicit: !!t.explicit }).catch(() => {});
    }
  }, [inRoom, room, buildOrder, shuffle, authUser, settings.historyEnabled, resumeAudioCtx]);

  const playSingle = useCallback((rawTrack, source = null) => {
    resumeAudioCtx();
    const track = normalizeTrack(rawTrack);
    if (!track) return;
    if (inRoom) {
      const existingIdx = room.queue?.findIndex((t) => String(t.id) === String(track.id) || (track.videoId && String(t.videoId) === String(track.videoId)));
      if (existingIdx !== undefined && existingIdx !== -1) {
        socketRef.current?.emit("playback-control", { roomId: room.id, action: "select", payload: { index: existingIdx } });
      } else {
        const newIndex = room.queue?.length || 0;
        socketRef.current?.emit("queue-add", { roomId: room.id, song: track });
        socketRef.current?.emit("playback-control", { roomId: room.id, action: "select", payload: { index: newIndex } });
      }
      return;
    }

    setPlaySource(source);
    const existingIdx = queueList.findIndex((t) => t.id === track.id);
    if (existingIdx !== -1) {
      const posInOrder = order.indexOf(existingIdx);
      if (posInOrder !== -1) { setInAuto(false); setPosInOrder(posInOrder); setIsPlaying(true); return; }
    }

    setQueueList([track]);
    setOrder([0]);
    setPosInOrder(0);
    setIsPlaying(true);
    setAutoSeedPin(track);
    setAutoList([]); setAutoCursor(-1); setInAuto(false); autoSeedKeyRef.current = null;
    if (authUser && settings.historyEnabled !== false) {
      Api.addHistory(track.videoId || track.id, { title: track.title, artistName: track.artist?.name || null, artists: trackArtists(track), thumbnail: track.cover, albumId: track.album?.id || null, albumTitle: track.album?.title || null, duration: track.duration, explicit: !!track.explicit }).catch(() => {});
    }
  }, [inRoom, room, queueList, order, authUser, settings.historyEnabled, resumeAudioCtx]);

  const radioSeqRef = useRef(0);
  const playRadio = useCallback((rawTrack, source = null) => {
    resumeAudioCtx();
    const track = normalizeTrack(rawTrack);
    if (!track) return;
    if (inRoom) { playSingle(track, source); return; }

    const seq = ++radioSeqRef.current;
    setQueueList([track]);
    setOrder([0]);
    setPosInOrder(0);
    setIsPlaying(true);
    setPlaySource(source);
    setAutoSeedPin(track);
    setAutoList([]); setAutoCursor(-1); setInAuto(false); autoSeedKeyRef.current = null;
    if (authUser && settings.historyEnabled !== false) {
      Api.addHistory(track.videoId || track.id, { title: track.title, artistName: track.artist?.name || null, artists: trackArtists(track), thumbnail: track.cover, albumId: track.album?.id || null, albumTitle: track.album?.title || null, duration: track.duration, explicit: !!track.explicit }).catch(() => {});
    }

    const similarArgs = track.source === "deezer"
      ? { trackId: track.id }
      : { title: track.title, artist: track.artist?.name || "" };

    Api.similar(similarArgs).then((res) => {
      if (seq !== radioSeqRef.current) return;
      const items = (res?.items || []).map(normalizeTrack).filter(Boolean).filter((t) => t.id !== track.id);
      if (!items.length) return;
      setQueueList((list) => {
        if (seq !== radioSeqRef.current || !(list.length === 1 && list[0].id === track.id)) return list;
        setOrder((ord) => {
          if (!(ord.length === 1 && ord[0] === 0)) return ord;
          const rest = items.map((_, i) => i + 1);
          if (shuffle) {
            for (let i = rest.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [rest[i], rest[j]] = [rest[j], rest[i]];
            }
          }
          return [0, ...rest];
        });
        return [...list, ...items];
      });
    }).catch(() => {});
  }, [inRoom, playSingle, authUser, settings.historyEnabled, shuffle, resumeAudioCtx]);

  useEffect(() => {
    if (inRoom) return;
    if (settings.autoplay === false) {
      if (!inAutoRef.current) autoSeedKeyRef.current = null;
      return;
    }
    const seed = autoSeedTrack;
    const key = autoplaySeedKey(seed);
    if (!key || autoSeedKeyRef.current === key) return;
    autoSeedKeyRef.current = key;
    const seq = ++autoSeqRef.current;

    const apply = (items) => {
      if (seq !== autoSeqRef.current) return;
      if (autoCursorRef.current >= 0 || inAutoRef.current) return;
      setAutoList(items);
      setAutoCursor(-1);
    };

    const cached = loadAutoplayCache(key);
    if (cached) { apply(cached); return; }
    if (!inAutoRef.current) setAutoList([]);

    loadAutoTracks(seed).then((items) => {
      if (seq !== autoSeqRef.current || autoSeedKeyRef.current !== key) return;
      const known = new Set(queueListRef.current.map((t) => String(t.id)));
      known.add(String(seed.id));
      const list = items.filter((t) => !known.has(String(t.id)));
      if (!list.length) return;
      saveAutoplayCache(key, list);
      apply(list);
    });
  }, [inRoom, autoSeedTrack, settings.autoplay, loadAutoTracks]);

  const suggestedQueue = useMemo(() => {
    if (inRoom || !autoList.length) return [];
    return autoList.slice(autoCursor + 1);
  }, [inRoom, autoList, autoCursor]);

  const promoteSuggestion = useCallback((track) => {
    if (!track) return;
    removeFromAuto(track.id);
    addToQueueEndRef.current?.(track);
  }, [removeFromAuto]);

  const dismissSuggestion = useCallback((track) => {
    if (track) removeFromAuto(track.id);
  }, [removeFromAuto]);

  const playSuggestion = useCallback((rawTrack) => {
    const track = normalizeTrack(rawTrack);
    if (!track || inRoom) return;
    const idx = autoListRef.current.findIndex((t) => String(t.id) === String(track.id));
    if (idx < 0) return;
    setAutoCursor(idx);
    setInAuto(true);
    setIsPlaying(true);
    recordHistory(track);
  }, [inRoom, recordHistory]);

  const togglePlay = useCallback(() => {
    if (!currentTrack) return;
    resumeAudioCtx();
    if (inRoom) {
      socketRef.current?.emit("playback-control", { roomId: room.id, action: isPlaying ? "pause" : "play" });
      return;
    }
    // Lagu sedang error: tombol play = coba lagi dengan tiket stream baru.
    if (playbackErrorRef.current && !isPlaying) { retryPlayback(); return; }
    autoResumeOnOnlineRef.current = false;
    setIsPlaying((p) => !p);
  }, [currentTrack, inRoom, room, isPlaying, resumeAudioCtx, retryPlayback]);

  const next = useCallback((auto = false) => {
    if (mixRef.current.active) { finalizeMixRef.current?.(); return; }
    if (inRoom) { socketRef.current?.emit("playback-control", { roomId: room.id, action: "next" }); return; }

    const hasQueueNext = posInOrder + 1 < order.length;

    const startAuto = () => {
      if (advanceAuto()) return true;
      extendAuto().then((nextList) => {
        if (!nextList) { if (auto) setIsPlaying(false); return; }
        advanceAutoFrom(nextList, autoCursorRef.current + 1);
      });
      return true;
    };

    if (inAutoRef.current) {
      if (hasQueueNext) { setInAuto(false); setPosInOrder(posInOrder + 1); return; }
      startAuto();
      return;
    }

    if (hasQueueNext) { setPosInOrder((p) => p + 1); return; }
    if (repeat === "all" && order.length) { setPosInOrder(0); return; }
    if (repeat !== "one" && settings.autoplay !== false) { startAuto(); return; }
    if (!auto) return;
    setIsPlaying(false);
  }, [inRoom, room, order.length, posInOrder, repeat, settings.autoplay, advanceAuto, advanceAutoFrom, extendAuto]);
  const nextRef = useRef(next);
  useEffect(() => { nextRef.current = next; }, [next]);

  const prev = useCallback(() => {
    if (inRoom) { socketRef.current?.emit("playback-control", { roomId: room.id, action: "prev" }); return; }
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) { audio.currentTime = 0; return; }
    if (inAutoRef.current) {
      if (autoCursorRef.current > 0) { setAutoCursor(autoCursorRef.current - 1); return; }
      setInAuto(false);
      return;
    }
    setPosInOrder((p) => (p <= 0 ? (repeat === "all" ? Math.max(order.length - 1, 0) : 0) : p - 1));
  }, [inRoom, room, order.length, repeat]);

  const seekRatio = useCallback((ratio) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (clipDuration || 0);
    if (!dur) return;
    const t = clamp(ratio, 0, 1) * dur;
    if (inRoom) { socketRef.current?.emit("playback-control", { roomId: room.id, action: "seek", payload: { position: t } }); return; }
    audio.currentTime = t;
    setCurrentTime(t);
    writeProgress(t, dur);
  }, [inRoom, room, clipDuration, writeProgress]);

  const seekTo = useCallback((seconds) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (clipDuration || 0);
    const t = clamp(seconds, 0, dur || seconds);
    if (inRoom) { socketRef.current?.emit("playback-control", { roomId: room.id, action: "seek", payload: { position: t } }); return; }
    audio.currentTime = t;
    setCurrentTime(t);
    writeProgress(t, dur);
  }, [inRoom, room, clipDuration, writeProgress]);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safe = (fn) => (...args) => { try { fn(...args); } catch {} };
    ms.setActionHandler("play", safe(() => { if (!isPlaying) togglePlay(); }));
    ms.setActionHandler("pause", safe(() => { if (isPlaying) togglePlay(); }));
    ms.setActionHandler("previoustrack", safe(() => prev()));
    ms.setActionHandler("nexttrack", safe(() => next()));
    ms.setActionHandler("seekto", safe((details) => {
      if (details?.seekTime != null) seekTo(details.seekTime);
    }));
    ms.setActionHandler("stop", safe(() => { if (isPlaying) togglePlay(); }));
    return () => {
      try {
        ms.setActionHandler("play", null);
        ms.setActionHandler("pause", null);
        ms.setActionHandler("previoustrack", null);
        ms.setActionHandler("nexttrack", null);
        ms.setActionHandler("seekto", null);
        ms.setActionHandler("stop", null);
      } catch {}
    };
  }, [isPlaying, togglePlay, prev, next, seekTo]);

  const toggleShuffle = useCallback(() => {
    setShuffle((s) => {
      const ns = !s;
      if (queueList.length) {
        const { order: curOrder, posInOrder: curPos } = orderPosRef.current;
        const curListIdx = curOrder[curPos];
        const newOrder = buildOrder(queueList.length, curListIdx, ns);
        const newPos = newOrder.indexOf(curListIdx);
        orderPosRef.current = { order: newOrder, posInOrder: newPos < 0 ? 0 : newPos };
        setOrder(newOrder);
        setPosInOrder(newPos < 0 ? 0 : newPos);
      }
      return ns;
    });
  }, [queueList.length, buildOrder]);

  const cycleRepeat = useCallback(() => setRepeat((r) => (r === "off" ? "all" : r === "all" ? "one" : "off")), []);
  const setVolume = useCallback((v) => { setVolumeState(clamp(v, 0, 1)); if (v > 0) setMuted(false); }, []);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  const toggleLike = useCallback(async (track) => {
    if (!authUser) { pushToast(t("toastLoginToSave")); return; }
    const key = String(track.videoId || track.id);
    const willLike = !liked.has(key);
    setLiked((prev) => { const n = new Set(prev); willLike ? n.add(key) : n.delete(key); return n; });
    pushToast(`${willLike ? t("toastAddedLiked") : t("toastRemovedLiked")} — ${track.title}`);
    try {
      if (willLike) await Api.like(key, { title: track.title, artistName: track.artist?.name || null, artists: trackArtists(track), thumbnail: track.cover, albumId: track.album?.id || null, albumTitle: track.album?.title || null, duration: track.duration, explicit: !!track.explicit });
      else await Api.unlike(key);
    } catch { pushToast(t("toastLikeFailed")); }
  }, [authUser, liked, pushToast, t]);

  const followedArtistIds = useMemo(() => new Set(followedArtists.map((a) => String(a.id))), [followedArtists]);
  const savedAlbumIds = useMemo(() => new Set(savedAlbums.map((a) => String(a.id))), [savedAlbums]);

  const toggleFollowArtist = useCallback(async (artist) => {
    if (!authUser) { pushToast(t("toastLoginToFollow")); return; }
    const id = artist?.id ? String(artist.id) : null;
    if (!id || !artist?.name) return;
    const willFollow = !followedArtists.some((a) => String(a.id) === id);
    const image = artist.image || artist.banner || null;
    setFollowedArtists((prev) => willFollow
      ? [{ id, name: artist.name, image }, ...prev.filter((a) => String(a.id) !== id)]
      : prev.filter((a) => String(a.id) !== id));
    pushToast(`${willFollow ? t("followedToast") : t("unfollowedToast")} ${artist.name}`);
    try {
      if (willFollow) await Api.followArtist(id, { name: artist.name, image });
      else await Api.unfollowArtist(id);
    } catch {
      setFollowedArtists((prev) => willFollow
        ? prev.filter((a) => String(a.id) !== id)
        : [{ id, name: artist.name, image }, ...prev.filter((a) => String(a.id) !== id)]);
      pushToast(t("toastFollowFailed"));
    }
  }, [authUser, followedArtists, pushToast, t]);

  const toggleSaveAlbum = useCallback(async (album) => {
    if (!authUser) { pushToast(t("toastLoginToSave")); return; }
    const id = album?.id ? String(album.id) : null;
    if (!id || !album?.title) return;
    const willSave = !savedAlbums.some((a) => String(a.id) === id);
    const entry = {
      id,
      title: album.title,
      cover: album.cover || null,
      artist: album.artist?.name ? { id: album.artist.id || null, name: album.artist.name } : null,
      releaseDate: album.releaseDate || null,
    };
    setSavedAlbums((prev) => willSave
      ? [entry, ...prev.filter((a) => String(a.id) !== id)]
      : prev.filter((a) => String(a.id) !== id));
    pushToast(`${willSave ? t("toastAlbumSaved") : t("toastAlbumRemoved")} — ${album.title}`);
    try {
      if (willSave) await Api.saveAlbum(id, { title: entry.title, cover: entry.cover, artistId: entry.artist?.id || null, artistName: entry.artist?.name || null, releaseDate: entry.releaseDate });
      else await Api.unsaveAlbum(id);
    } catch {
      setSavedAlbums((prev) => willSave
        ? prev.filter((a) => String(a.id) !== id)
        : [entry, ...prev.filter((a) => String(a.id) !== id)]);
      pushToast(t("toastAlbumFailed"));
    }
  }, [authUser, savedAlbums, pushToast, t]);

  const addToQueueEnd = useCallback((rawTrack) => {
    const track = normalizeTrack(rawTrack);
    if (!track) return;
    removeFromAuto(track.id);
    if (inRoom) { socketRef.current?.emit("queue-add", { roomId: room.id, song: track }); pushToast(`${t("toastAddedRoomQueue")} — ${track.title}`); return; }
    setQueueList((list) => {
      const newList = [...list, track];
      setOrder((ord) => [...ord, newList.length - 1]);
      return newList;
    });
    pushToast(`${t("toastAddedQueue")} — ${track.title}`);
  }, [inRoom, room, pushToast, t]);
  useEffect(() => { addToQueueEndRef.current = addToQueueEnd; }, [addToQueueEnd]);

  const playNextInQueue = useCallback((rawTrack) => {
    const track = normalizeTrack(rawTrack);
    if (inRoom) { addToQueueEnd(track); return; }
    setQueueList((list) => {
      const newList = [...list, track];
      setOrder((ord) => { const c = [...ord]; c.splice(posInOrder + 1, 0, newList.length - 1); return c; });
      return newList;
    });
    pushToast(`${t("toastPlayAfterThis")} — ${track.title}`);
  }, [inRoom, addToQueueEnd, posInOrder, pushToast, t]);

  const addAllToQueueEnd = useCallback((rawTracks) => {
    const tracks = (rawTracks || []).map(normalizeTrack).filter(Boolean);
    if (!tracks.length) return;
    if (inRoom) { tracks.forEach((track) => socketRef.current?.emit("queue-add", { roomId: room.id, song: track })); pushToast(t("toastAddedQueue")); return; }
    setQueueList((list) => {
      const newList = [...list, ...tracks];
      setOrder((ord) => [...ord, ...tracks.map((_, i) => list.length + i)]);
      return newList;
    });
    pushToast(t("toastAddedQueue"));
  }, [inRoom, room, pushToast, t]);

  const playAllNext = useCallback((rawTracks) => {
    const tracks = (rawTracks || []).map(normalizeTrack).filter(Boolean);
    if (!tracks.length) return;
    if (inRoom) { addAllToQueueEnd(tracks); return; }
    setQueueList((list) => {
      const newList = [...list, ...tracks];
      setOrder((ord) => {
        const c = [...ord];
        const inserted = tracks.map((_, i) => list.length + i);
        c.splice(posInOrder + 1, 0, ...inserted);
        return c;
      });
      return newList;
    });
    pushToast(t("toastPlayAfterThis"));
  }, [inRoom, addAllToQueueEnd, posInOrder, pushToast, t]);

  const removeFromQueue = useCallback((upNextIndex) => {
    if (inRoom) {
      const absolutePos = (room?.currentIndex ?? -1) + 1 + upNextIndex;
      socketRef.current?.emit("queue-remove", { roomId: room.id, position: absolutePos });
      return;
    }
    setOrder((ord) => {
      const absolutePos = posInOrder + 1 + upNextIndex;
      return ord.filter((_, i) => i !== absolutePos);
    });
  }, [inRoom, room, posInOrder]);

  const moveQueueItem = useCallback((fromUpNextIndex, toUpNextIndex) => {
    if (fromUpNextIndex === toUpNextIndex) return;
    if (inRoom) {
      const base = (room?.currentIndex ?? -1) + 1;
      socketRef.current?.emit("queue-reorder", { roomId: room.id, from: base + fromUpNextIndex, to: base + toUpNextIndex });
      return;
    }
    setOrder((ord) => {
      const base = posInOrder + 1;
      const next = [...ord];
      const [moved] = next.splice(base + fromUpNextIndex, 1);
      if (moved === undefined) return ord;
      next.splice(base + toUpNextIndex, 0, moved);
      return next;
    });
  }, [inRoom, room, posInOrder]);

  const selectQueuePosition = useCallback((absolutePosition) => {
    if (inRoom) {
      socketRef.current?.emit("playback-control", { roomId: room.id, action: "select", payload: { index: absolutePosition } });
      return;
    }
    setInAuto(false);
    setPosInOrder(clamp(absolutePosition, 0, Math.max(order.length - 1, 0)));
    setIsPlaying(true);
  }, [inRoom, room, order.length]);

  const clearUpNext = useCallback(() => {
    if (inRoom) { socketRef.current?.emit("queue-clear", { roomId: room.id }); pushToast(t("toastQueueCleared")); return; }
    setOrder((ord) => ord.slice(0, posInOrder + 1));
    pushToast(t("toastQueueCleared"));
  }, [inRoom, room, posInOrder, pushToast, t]);

  const createPlaylist = useCallback(async (name, description) => {
    if (!authUser) { pushToast(t("toastLoginToCreatePlaylist")); return null; }
    try {
      const pl = await Api.createPlaylist({ name, description, isPublic: false });
      setPlaylists((p) => [...p, { ...pl, songs: [] }]);
      pushToast(`${t("toastPlaylistCreated")} "${name}"`);
      return pl.id;
    } catch { pushToast(t("toastPlaylistCreateFailed")); return null; }
  }, [authUser, pushToast, t]);

  const setPlaylistDetail = useCallback((detail) => {

    const songs = (detail.songs || []).map((s) => ({
      id: s.video_id,
      videoId: s.video_id,
      title: s.title,
      artist: s.artist || (s.artist_name ? { name: s.artist_name } : null),
      artists: s.artists || null,
      album: s.album || null,
      cover: s.thumbnail,
      duration: s.duration,
      explicit: !!s.explicit,
    }));
    setPlaylists((list) => {
      const exists = list.some((pl) => String(pl.id) === String(detail.id));
      if (exists) return list.map((pl) => String(pl.id) === String(detail.id) ? { ...pl, ...detail, songs } : pl);
      return [...list, { ...detail, songs }];
    });
  }, []);

  const addToPlaylist = useCallback(async (playlistId, rawTrack) => {
    const track = normalizeTrack(rawTrack);
    const key = track.videoId || track.id;

    setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) && !pl.songs?.some((s) => String(s.videoId || s.id) === String(key))
      ? { ...pl, songs: [...(pl.songs || []), track] } : pl)));
    try {
      await Api.addSong(playlistId, key, { title: track.title, artistName: track.artist?.name || null, artists: trackArtists(track), thumbnail: track.cover, albumId: track.album?.id || null, albumTitle: track.album?.title || null, duration: track.duration, explicit: !!track.explicit });
      pushToast(t("toastAddedToPlaylist"));
    } catch { pushToast(t("toastAddToPlaylistFailed")); }
  }, [pushToast, t]);

  const removeFromPlaylist = useCallback(async (playlistId, trackId) => {
    setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) ? { ...pl, songs: pl.songs.filter((s) => String(s.id) !== String(trackId)) } : pl)));
    try { await Api.removeSong(playlistId, trackId); } catch { pushToast(t("toastRemoveFromPlaylistFailed")); }
  }, [pushToast, t]);

  const deletePlaylist = useCallback(async (playlistId) => {
    setPlaylists((list) => list.filter((p) => String(p.id) !== String(playlistId)));
    try { await Api.deletePlaylist(playlistId); pushToast(t("toastPlaylistDeleted")); } catch { pushToast(t("toastPlaylistDeleteFailed")); }
  }, [pushToast, t]);

  const setPlaylistCover = useCallback(async (playlistId, thumbnailUrl, videoId = null) => {
    const prev = playlists.find((p) => String(p.id) === String(playlistId));
    const prevCover = prev?.cover_thumbnail;
    setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) ? { ...pl, cover_thumbnail: thumbnailUrl } : pl)));
    try {
      await Api.updatePlaylist(playlistId, { coverThumbnail: thumbnailUrl, coverVideoId: videoId });
      pushToast(t("coverUpdatedToast"));
    } catch {
      setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) ? { ...pl, cover_thumbnail: prevCover } : pl)));
      pushToast(t("coverUpdateFailedToast"));
    }
  }, [playlists, pushToast, t]);

  const updatePlaylistMeta = useCallback(async (playlistId, { name, description, isPublic } = {}) => {
    const prev = playlists.find((p) => String(p.id) === String(playlistId));
    if (!prev) return false;
    const patch = {};
    if (name !== undefined) patch.name = name;
    if (description !== undefined) patch.description = description;
    if (isPublic !== undefined) patch.isPublic = isPublic;
    setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) ? {
      ...pl,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(isPublic !== undefined ? { is_public: isPublic } : {}),
    } : pl)));
    try {
      await Api.updatePlaylist(playlistId, patch);
      pushToast(t("playlistUpdatedToast"));
      return true;
    } catch {
      setPlaylists((list) => list.map((pl) => (String(pl.id) === String(playlistId) ? prev : pl)));
      pushToast(t("playlistUpdateFailedToast"));
      return false;
    }
  }, [playlists, pushToast, t]);

  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);
  const authUserRef = useRef(authUser);
  useEffect(() => { authUserRef.current = authUser; }, [authUser]);
  const tRef = useRef(t);
  useEffect(() => { tRef.current = t; }, [t]);
  const prevMemberCountRef = useRef(0);
  const firstSyncPendingRef = useRef(false);

  const applyRoomState = useCallback((fullRoom, action) => {
    const isFirstSync = firstSyncPendingRef.current;
    firstSyncPendingRef.current = false;
    const allowAutoplay = !isFirstSync || settingsRef.current.autoJoinRoomAudio !== false;
    const hardSeek = isFirstSync || ["seek", "select", "next", "prev"].includes(action);

    roomSyncRef.current = { position: fullRoom.position || 0, hardSeek, allowAutoplay };
    setRoomSyncTick((v) => v + 1);

    if (isFirstSync) setChatMessages(Array.isArray(fullRoom.chatMessages) ? fullRoom.chatMessages : []);
    setRoom(fullRoom);
    prevMemberCountRef.current = fullRoom.members?.length || 0;
    setQueueList(fullRoom.queue.map(normalizeTrack));
    setOrder(fullRoom.queue.map((_, i) => i));
    setPosInOrder(fullRoom.currentIndex >= 0 ? fullRoom.currentIndex : 0);
    setIsPlaying(isFirstSync ? (fullRoom.isPlaying && allowAutoplay) : fullRoom.isPlaying);
  }, []);

  const ensureSocket = useCallback(() => {
    if (socketRef.current) return socketRef.current;
    const socket = io(SOCKET_ORIGIN, {
      path: SOCKET_PATH,
      withCredentials: true,
      auth: (cb) => cb(getAuthToken() ? { token: getAuthToken() } : {}),
      autoConnect: true,
      transports: ["websocket", "polling"],
    });
    socket.on("members-updated", (members) => {
      setRoom((r) => {
        if (!r) return r;
        const isHost = authUserRef.current && r.hostId === authUserRef.current.id;
        if (isHost && settingsRef.current.notifyRoomInvite !== false && members.length > prevMemberCountRef.current && prevMemberCountRef.current > 0) {
          const joined = members.find((m) => !r.members?.some((old) => old.id === m.id));
          if (joined) pushToast(`${joined.username} ${tRef.current("toastMemberJoined")}`);
        }
        prevMemberCountRef.current = members.length;
        return { ...r, members };
      });
    });
    socket.on("queue-updated", ({ queue, currentIndex }) => {
      setRoom((r) => (r ? { ...r, queue, currentIndex } : r));
      setQueueList(queue.map(normalizeTrack));
      setOrder(queue.map((_, i) => i));
      setPosInOrder(currentIndex >= 0 ? currentIndex : 0);
    });
    socket.on("playback-sync", (fullRoom) => { applyRoomState(fullRoom, fullRoom.action); });
    socket.on("skip-vote-updated", ({ count, total, needed }) => {
      setRoom((r) => (r ? { ...r, skipVote: { count, total, needed } } : r));
    });
    socket.on("chat-message", (msg) => {
      setChatMessages((prev) => {
        const next = [...prev, msg];
        return next.length > 300 ? next.slice(-300) : next;
      });
    });
    socketRef.current = socket;
    return socket;
  }, [applyRoomState]);

  const refreshPublicRooms = useCallback(() => { Api.publicRooms().then(setPublicRooms).catch(() => {}); }, []);

  const createRoom = useCallback((opts) => new Promise((resolve) => {
    if (!authUser) { pushToast(t("toastLoginToCreateRoom")); resolve(null); return; }
    const socket = ensureSocket();
    firstSyncPendingRef.current = true;
    socket.emit("create-room", opts, (res) => {
      if (res.error) { setRoomError(res.error); pushToast(res.error); resolve(null); return; }
      setRoomError(null);
      applyRoomState(res.room, "select");
      resolve(res.room);
    });
  }), [authUser, ensureSocket, applyRoomState, pushToast, t]);

  const joinRoom = useCallback((id, password) => new Promise((resolve) => {
    if (!authUser) { pushToast(t("toastLoginToJoinRoom")); resolve(null); return; }
    const socket = ensureSocket();
    firstSyncPendingRef.current = true;
    socket.emit("join-room", { roomId: id, password }, (res) => {
      if (res.error) { setRoomError(res.error); resolve(null); return; }
      setRoomError(null);
      applyRoomState(res.room, "select");
      resolve(res.room);
    });
  }), [authUser, ensureSocket, applyRoomState, pushToast, t]);

  const leaveRoom = useCallback(() => {
    socketRef.current?.emit("leave-room");
    setRoom(null);
    roomSyncRef.current = null;
    setQueueList([]); setOrder([]); setPosInOrder(0); setIsPlaying(false);
    setAutoSeedPin(null);
    setAutoList([]); setAutoCursor(-1); setInAuto(false); autoSeedKeyRef.current = null;
    setChatMessages([]);
  }, []);

  const sendChatMessage = useCallback((text, extra = {}) => {
    if (!room || !authUser) return;
    const payload = { roomId: room.id, ...extra };
    const trimmed = (text || "").trim();
    if (trimmed) payload.text = trimmed.slice(0, 500);
    socketRef.current?.emit("chat-message", payload);
  }, [room, authUser]);

  const voteSkip = useCallback(() => new Promise((resolve) => {
    if (!room || !authUser) { resolve(null); return; }
    socketRef.current?.emit("skip-vote", { roomId: room.id }, (res) => resolve(res || null));
  }), [room, authUser]);

  useEffect(() => { roomRef.current = room; }, [room]);
  useEffect(() => { roomAdvanceKeyRef.current = null; }, [room?.id, room?.currentIndex]);

  const fetchRoomRecommendation = useCallback(async (seeds, queue) => {
    const known = new Set();
    queue.forEach((q) => { known.add(String(q.id)); if (q.videoId) known.add(String(q.videoId)); });
    for (const seed of seeds) {
      if (!seed) continue;
      try {
        const args = seed.source === "deezer"
          ? { trackId: seed.id }
          : { title: seed.title, artist: seed.artist?.name || (typeof seed.artist === "string" ? seed.artist : "") };
        const res = await Api.similar(args);
        const pick = (res?.items || [])
          .map(normalizeTrack)
          .filter(Boolean)
          .find((x) => x.source !== "local" && !known.has(String(x.id)) && !(x.videoId && known.has(String(x.videoId))));
        if (pick) return pick;
      } catch { }
    }
    return null;
  }, []);

  const handleRoomTrackEnded = useCallback(async () => {
    const me = authUserRef.current;
    const sock = socketRef.current;
    if (!room || !me || !sock) return;
    const members = room.members || [];
    const hostPresent = members.some((m) => m.id === room.hostId);
    const leaderId = hostPresent ? room.hostId : members[0]?.id;
    if (leaderId !== me.id) return;

    const queue = room.queue || [];
    const idx = room.currentIndex ?? -1;
    const key = `${room.id}:${idx}`;
    if (roomAdvanceKeyRef.current === key) return;
    roomAdvanceKeyRef.current = key;
    setTimeout(() => { if (roomAdvanceKeyRef.current === key) roomAdvanceKeyRef.current = null; }, 8000);

    if (idx >= 0 && idx < queue.length - 1) {
      sock.emit("playback-control", { roomId: room.id, action: "next" });
      return;
    }

    if (settingsRef.current.autoplay === false) {
      sock.emit("playback-control", { roomId: room.id, action: "pause" });
      pushToast(tRef.current("toastAutoplayOff"));
      return;
    }

    const seeds = [queue[idx], queue[idx - 1]].filter(Boolean).map(normalizeTrack);
    const pick = await fetchRoomRecommendation(seeds, queue);

    const latest = roomRef.current;
    if (!latest || latest.id !== room.id || latest.currentIndex !== idx) return;
    const latestQueue = latest.queue || [];
    if (latestQueue.length > idx + 1) {
      sock.emit("playback-control", { roomId: room.id, action: "next" });
      return;
    }
    if (!pick) {
      sock.emit("playback-control", { roomId: room.id, action: "pause" });
      pushToast(tRef.current("toastRoomNoRecommend"));
      return;
    }
    sock.emit("queue-add", { roomId: room.id, song: pick });
    sock.emit("playback-control", { roomId: room.id, action: "select", payload: { index: latestQueue.length } });
    pushToast(`${tRef.current("toastRoomAutoRecommend")} — ${pick.title}`);
  }, [room, pushToast, fetchRoomRecommendation]);
  useEffect(() => { roomTrackEndedRef.current = handleRoomTrackEnded; }, [handleRoomTrackEnded]);

  useEffect(() => () => { socketRef.current?.disconnect(); }, []);

  const upNext = useMemo(() => order.slice(posInOrder + 1).map((i) => queueList[i]).filter(Boolean), [order, posInOrder, queueList]);
  const history = useMemo(() => order.slice(0, posInOrder).map((i) => queueList[i]).filter(Boolean), [order, posInOrder, queueList]);

  const selectAppleQuality = useCallback((id, entry = null) => {
    const nextId = id && typeof id === "string" ? id.trim() || null : null;
    setPreferredAppleQuality(nextId);
    nextResolvedRef.current = null;
    if (!currentTrack || currentTrack.source === "local") return;
    if (currentTrack.videoId) Api.invalidateStreamTicket(currentTrack.videoId);
    const cachedVid = resolvedFullCache.current.get(currentTrack.id);
    if (cachedVid) Api.invalidateStreamTicket(cachedVid);
    if (inRoom) return;
    setSwitchingQualityId(nextId || "__auto__");
    recoverPlaybackRef.current?.("quality", null, { immediate: true, resetRetries: true, appleEntry: entry });
  }, [currentTrack, inRoom]);

  const value = {
    queueList, order, posInOrder, currentTrack, upNext, history,
    currentTrackHasLyrics, playSource,
    isPlaying, duration: clipDuration, isPreviewClip, audioFormat, loadingAudio,
    appleQuality, switchingQualityId, selectAppleQuality,
    playbackError, retryPlayback, reportPlaybackError,
    isMixing, mixMarkerRatio, mixSeconds,
    volume, muted, shuffle, repeat, liked, playlists,
    followedArtists, followedArtistIds, toggleFollowArtist, savedAlbums, savedAlbumIds, toggleSaveAlbum,
    playList, togglePlay, next, prev, seekRatio, seekTo, toggleShuffle, cycleRepeat,
    setShuffle,
    setVolume, toggleMute, toggleLike, addToQueueEnd, playNextInQueue, addAllToQueueEnd, playAllNext,
    removeFromQueue, moveQueueItem, clearUpNext, selectQueuePosition,
    playSingle, playRadio, createPlaylist, addToPlaylist, removeFromPlaylist, deletePlaylist, setPlaylistDetail, setPlaylistCover, updatePlaylistMeta, refreshPlaylists,
    registerProgressEl,
    suggestedQueue, promoteSuggestion, dismissSuggestion, playSuggestion,
    room, publicRooms, roomError, refreshPublicRooms, createRoom, joinRoom, leaveRoom,
    chatMessages, sendChatMessage, voteSkip,
    promptCast, getAudioSrc,
    localTracks, localScan, scanLocalFiles, clearLocalLibrary,
    getAnalyser, getAudioContext, outputDevice, setOutputDevice,
  };
  return <PlayerCtx.Provider value={value}>{children}</PlayerCtx.Provider>;
}