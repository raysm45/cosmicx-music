import React, { useState, useEffect, useRef, lazy, Suspense } from "react";
import { ServerDownPage } from "./pages/ServerDownPage.jsx";
import { useBackendHealth } from "./lib/health.js";
import { SERVER_DOWN_MODE, SERVER_DOWN_INFO } from "./lib/siteMode.js";
import { RouterProvider, useRouter } from "./router.jsx";
import { useRouteSeo } from "./lib/seo.js";
import { isLowEndDevice } from "./lib/perf.js";
import {
  UIProvider, PlayerProvider, useUI, usePlayer,
  SIDEBAR_COLLAPSED_W,
} from "./context.jsx";
import {
  ErrorBoundary, Sidebar, TopBar, PlayerBar, MobileDock, NowPlayingSheet, QueueSheet, AmQueuePanel,
  GlobalContextMenu, AddToPlaylistModal, CreditsModal, ToastHost, ViewLoading, LyricsOverlay,
  LyricsPrefetch, AiAssistantWidget,
} from "./components.jsx";
import { CookieConsent } from "./CookieConsent.jsx";
import { NowPlayingDesktop } from "./NowPlayingDesktop.jsx";
import { useCoverTheme } from "./lib/coverTheme.js";
import { FluidBackground } from "./lib/FluidBackground.jsx";
import { useSyncedCoverTrack } from "./lib/coverSync.js";
import { DownloadSheetHost } from "./DownloadSheet.jsx";
import { LyricShareHost } from "./LyricShareSheet.jsx";
import { ImpersonateBanner } from "./ImpersonateBanner.jsx";
import { AnnouncementBanner } from "./AnnouncementBanner.jsx";
import { LandingPage, LoginPage } from "./pages/AuthPages.jsx";
import { HomePage } from "./pages/HomePage.jsx";
import { NewTrendingPage, BestAlbumsPage, EditorsPicksPage } from "./pages/FeedPages.jsx";
const pageLoaders = {
  search: () => import("./pages/SearchPage.jsx"),
  category: () => import("./pages/CategoryPage.jsx"),
  catalog: () => import("./pages/CatalogPages.jsx"),
  library: () => import("./pages/LibraryPages.jsx"),
  rooms: () => import("./pages/RoomPages.jsx"),
  settings: () => import("./pages/SettingsPage.jsx"),
  shorts: () => import("./pages/ShortsPage.jsx"),
  maintenance: () => import("./pages/MaintenancePage.jsx"),
  replay: () => import("./pages/ReplayPage.jsx"),
};
const lazyPage = (key, exportName) =>
  lazy(() => pageLoaders[key]().then((m) => ({ default: m[exportName] })));

const SearchPage = lazyPage("search", "SearchPage");
const CategoryPage = lazyPage("category", "CategoryPage");
const ArtistPage = lazyPage("catalog", "ArtistPage");
const AlbumPage = lazyPage("catalog", "AlbumPage");
const LibraryPage = lazyPage("library", "LibraryPage");
const LikedPage = lazyPage("library", "LikedPage");
const PlaylistPage = lazyPage("library", "PlaylistPage");
const ImportPage = lazyPage("library", "ImportPage");
const LibraryLocalPage = lazyPage("library", "LibraryLocalPage");
const RoomLobbyPage = lazyPage("rooms", "RoomLobbyPage");
const RoomPage = lazyPage("rooms", "RoomPage");
const SettingsPage = lazyPage("settings", "SettingsPage");
const ShortsPage = lazyPage("shorts", "ShortsPage");
const MaintenancePage = lazyPage("maintenance", "MaintenancePage");
const ReplayPage = lazyPage("replay", "ReplayPage");
const DonatePage = lazy(() => import("./pages/DonatePage.jsx").then((m) => ({ default: m.DonatePage })));

function useIsMobile(breakpoint = 860) {
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.matchMedia(`(max-width:${breakpoint}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width:${breakpoint}px)`);
    const onChange = (e) => setIsMobile(e.matches);
    mq.addEventListener ? mq.addEventListener("change", onChange) : mq.addListener(onChange);
    return () => (mq.removeEventListener ? mq.removeEventListener("change", onChange) : mq.removeListener(onChange));
  }, [breakpoint]);
  return isMobile;
}

const FULL_BLEED_ROUTES = new Set(["home", "newTrending", "editorsPicks", "bestAlbums", "category"]);

function AppFluidBackdrop({ track, paused }) {
  const { settings } = useUI();
  const { isPlaying } = usePlayer();
  const snap = useSyncedCoverTrack(track, 520);
  if (!snap.cover) return null;
  const reduce = !!settings.reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches || isLowEndDevice();
  return (
    <div className="cosmicx-app-fluid" aria-hidden="true">
      <FluidBackground src={snap.cover} active={!paused} playing={isPlaying} still={reduce} />
      <div className="cosmicx-app-fluid-scrim" />
    </div>
  );
}

const PAGE_BY_ROUTE = {
  home: HomePage,
  newTrending: NewTrendingPage,
  editorsPicks: EditorsPicksPage,
  bestAlbums: BestAlbumsPage,
  search: SearchPage,
  category: CategoryPage,
  library: LibraryPage,
  libraryImport: ImportPage,
  libraryLocal: LibraryLocalPage,
  liked: LikedPage,
  shorts: ShortsPage,
  playlist: PlaylistPage,
  artist: ArtistPage,
  album: AlbumPage,
  roomLobby: RoomLobbyPage,
  room: RoomPage,
  settings: SettingsPage,
  replay: ReplayPage,
  replayYear: ReplayPage,
};

function AppInner() {
  const { name, params } = useRouter();
  useRouteSeo(name, params.id);
  useCoverTheme();
  const {
    authChecked, authUser, sidebarWidth, sidebarCollapsed,
    mobileQueueOpen, openMobileQueue, closeMobileQueue, lyricsOpen, closeLyrics, sidebarQueueOpen, closeSidebarQueue, settings,
  } = useUI();
  const { currentTrack } = usePlayer();
  const isMobile = useIsMobile(860);
  useEffect(() => {
    if (isLowEndDevice()) return undefined;
    const run = () => ["search", "library", "catalog"].forEach((k) => pageLoaders[k]().catch(() => {}));
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(run, { timeout: 8000 });
      return () => window.cancelIdleCallback && window.cancelIdleCallback(id);
    }
    const id = setTimeout(run, 4000);
    return () => clearTimeout(id);
  }, []);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [fullPlayerOpen, setFullPlayerOpen] = useState(false);
  useEffect(() => { if (isMobile && fullPlayerOpen) setFullPlayerOpen(false); }, [isMobile, fullPlayerOpen]);

  const anyModalOpen = nowPlayingOpen || fullPlayerOpen || mobileQueueOpen || lyricsOpen || !!sidebarQueueOpen;
  const closeAllModals = () => { setNowPlayingOpen(false); setFullPlayerOpen(false); closeMobileQueue(); closeLyrics(); if (closeSidebarQueue) closeSidebarQueue(); };

  const prevNameRef = useRef(name);
  useEffect(() => {
    if (settings.closeModalsOnNavigation && prevNameRef.current !== name) closeAllModals();
    prevNameRef.current = name;
  }, [name, settings.closeModalsOnNavigation]);

  const modalOpenRef = useRef(anyModalOpen);
  useEffect(() => { modalOpenRef.current = anyModalOpen; }, [anyModalOpen]);

  useEffect(() => {
    if (!settings.interceptBackToCloseModals) return undefined;
    if (anyModalOpen) window.history.pushState({ cosmicxModal: true }, "");
  }, [anyModalOpen, settings.interceptBackToCloseModals]);

  useEffect(() => {
    if (!settings.interceptBackToCloseModals) return undefined;
    const onPop = () => { if (modalOpenRef.current) closeAllModals(); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [settings.interceptBackToCloseModals]);

  if (name === "donate") {
    return (
      <>
        <AnnouncementBanner standalone />
        <Suspense fallback={<div className="cosmicx-boot"><ViewLoading /></div>}><DonatePage /></Suspense>
      </>
    );
  }
  if (!authChecked) return <div className="cosmicx-boot"><ViewLoading /></div>;
  if (name === "landing") return <><AnnouncementBanner standalone /><LandingPage /></>;
  if (name === "login") {
    return <><AnnouncementBanner standalone /><LoginPage /></>;
  }

  if (!authUser) {
    return <><AnnouncementBanner standalone /><LoginPage /></>;
  }

  const Page = PAGE_BY_ROUTE[name] || HomePage;
  const isImmersiveShorts = isMobile && name === "shorts";
  const showAppFluid = !isMobile && settings.dynamicColors === true && !settings.highContrast;

  const queuePanelOpen = !isMobile && mobileQueueOpen;
  const shellStyle = {
    "--sidebar-w": sidebarCollapsed ? `${SIDEBAR_COLLAPSED_W}px` : `${sidebarWidth}px`,
    // Panel antrean melayang di atas konten (konten tidak menyempit), jadi hanya player bar yang bergeser ke tengah area kiri.
    "--rightpanel-w": queuePanelOpen ? "var(--am-queue-w, 300px)" : "0px",
  };

  return (
    <div className={`cosmicx-shell ${isMobile ? "is-mobile" : ""} ${showAppFluid ? "has-app-fluid" : ""} ${queuePanelOpen ? "has-queue-panel" : ""}`} style={shellStyle}>
      {showAppFluid && <AppFluidBackdrop track={currentTrack} paused={fullPlayerOpen} />}
      {!isMobile && <Sidebar />}
      <main className="cosmicx-main">
        <AnnouncementBanner />
        <div className="cosmicx-main-stage">
          {!isImmersiveShorts && name !== "search" && <TopBar isMobile={isMobile} />}
          <div id="cosmicx-content-scroll" className={`cosmicx-content cosmicx-scroll ${isMobile ? "is-mobile" : ""} ${name === "shorts" ? "no-pad" : ""} ${FULL_BLEED_ROUTES.has(name) ? "home-full" : ""}`}
            style={{ paddingBottom: name === "shorts" ? 0 : (isMobile ? (currentTrack ? "calc(var(--sp-tab-h) + var(--sp-mini-h) + var(--sp-mini-gap) + var(--safe-b) + 24px)" : "calc(var(--sp-tab-h) + var(--safe-b) + 24px)") : (currentTrack ? 98 : 24)) }}>
            <ErrorBoundary key={name + JSON.stringify(params)}>
              <Suspense fallback={<ViewLoading />}><Page /></Suspense>
            </ErrorBoundary>
          </div>
        </div>
      </main>
      {!isMobile && <PlayerBar onOpenNowPlaying={() => setNowPlayingOpen(true)} onOpenFullscreen={() => setFullPlayerOpen(true)} />}
      <AiAssistantWidget />

      {isMobile && <LyricsPrefetch />}
      {isMobile && !isImmersiveShorts && <MobileDock onExpandPlayer={() => setNowPlayingOpen(true)} />}
      <NowPlayingSheet open={nowPlayingOpen} onClose={() => setNowPlayingOpen(false)} onOpenQueue={() => { setNowPlayingOpen(false); openMobileQueue(); }} />
      {isMobile
        ? <QueueSheet open={mobileQueueOpen} onClose={closeMobileQueue} />
        : <AmQueuePanel open={mobileQueueOpen} onClose={closeMobileQueue} />}
      {!isMobile && <NowPlayingDesktop open={fullPlayerOpen} onClose={() => setFullPlayerOpen(false)} />}

      <AddToPlaylistModal />
      <CreditsModal />
      <DownloadSheetHost />
      <LyricShareHost />
      <LyricsOverlay />
      <GlobalContextMenu />
      <ToastHost isMobile={isMobile} />
    </div>
  );
}

const MANUAL_MAINTENANCE_MODE = false;

export default function App() {
  const { down: backendDown, retryInSeconds, retryNow } = useBackendHealth({ enabled: SERVER_DOWN_MODE === "auto" });
  const previewMaintenance =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("maintenance") === "1";

  if (MANUAL_MAINTENANCE_MODE || previewMaintenance) {
    return <Suspense fallback={null}><MaintenancePage /></Suspense>;
  }

  if (SERVER_DOWN_MODE === "manual") {
    return <ServerDownPage {...SERVER_DOWN_INFO} />;
  }

  const showServerDown = SERVER_DOWN_MODE === "auto" && backendDown;

  return (
    <ErrorBoundary>
      <RouterProvider>
        <UIProvider>
          <PlayerProvider>
            <AppInner />
            {showServerDown && (
              <ServerDownPage retryInSeconds={retryInSeconds} onRetryNow={retryNow} {...SERVER_DOWN_INFO} />
            )}
          </PlayerProvider>
          <CookieConsent />
          <ImpersonateBanner />
        </UIProvider>
      </RouterProvider>
    </ErrorBoundary>
  );
}