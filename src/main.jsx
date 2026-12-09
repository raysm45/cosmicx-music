import "./lib/migrateStorage.js";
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
import "./styles/home-listen.css";
import "./styles/shell-clean.css";
import "./styles/am-glass.css";
import "./styles/replay.css";
import "./styles/settings.css";
import { applyLiquidGlass, readCachedLiquidGlass } from "./lib/perf.js";
import { captureImpersonateToken } from "./lib/impersonate.js";

applyLiquidGlass(readCachedLiquidGlass());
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