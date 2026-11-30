import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./styles/global.css";
import "./styles/nowplaying-mobile.css";
import "./styles/spotify-shell.css";
import "./styles/refine.css";
import "./styles/ai-assistant.css";
import "./styles/lossless-badge.css";
import "./styles/home-mobile.css";
import "./styles/explore-showcase.css";
import "./styles/audio-fx.css";
import "./styles/immersive-fix.css";
import "./styles/search-apple.css";
import { applyLiquidGlass, readCachedLiquidGlass } from "./lib/perf.js";
import { captureImpersonateToken } from "./lib/impersonate.js";
import { warmExploreFeed } from "./lib/exploreCache.js";

applyLiquidGlass(readCachedLiquidGlass());
// Mulai mengunduh thumbnail feed Explore dari cache sebelum React selesai boot.
warmExploreFeed();

captureImpersonateToken();

function start() {
  ReactDOM.createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
start();
const loadLyricsElement = () => import("./vendor/am-lyrics/am-lyrics.ts").catch(() => {});
if ("requestIdleCallback" in window) window.requestIdleCallback(loadLyricsElement, { timeout: 2500 });
else setTimeout(loadLyricsElement, 1500);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}