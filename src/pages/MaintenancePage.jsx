import React, { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { CosmicxLogo } from "../lib/brand.jsx";
import "../styles/maintenance-snow.css";

/**
 * Konfigurasi status pemeliharaan Stream Lossless.
 * Ubah angka progres, tahap aktif, atau estimasi di bawah ini kapan saja.
 */
export const MAINTENANCE_CONFIG = {
  progress: 68,
  currentStage: "Optimalisasi server & buffer Stream Lossless",
  eta: "Segera kembali",
  domain: "music.cosmicx.fun",
};

function clampPercent(value) {
  return Math.round(Math.min(100, Math.max(0, value)));
}

function createSnowflake(width, height, initial = false) {
  const depth = Math.random();
  const isCrystal = Math.random() < 0.14;
  const isGoldMote = !isCrystal && Math.random() < 0.12;
  return {
    x: Math.random() * width,
    y: initial ? Math.random() * height : -14 - Math.random() * 36,
    radius: isCrystal ? 2.8 + depth * 2.5 : isGoldMote ? 1.1 + depth * 1.4 : 1.1 + depth * 2.4,
    speedY: isGoldMote ? 0.28 + depth * 0.55 : 0.4 + depth * 1.05,
    speedX: (Math.random() - 0.5) * 0.34,
    swayAmp: 0.25 + depth * 0.48,
    swayFreq: 0.008 + Math.random() * 0.012,
    phase: Math.random() * Math.PI * 2,
    opacity: isCrystal ? 0.35 + depth * 0.42 : isGoldMote ? 0.3 + depth * 0.45 : 0.3 + depth * 0.58,
    depth,
    isCrystal,
    isGoldMote,
  };
}

function createNightStar(width, height) {
  return {
    x: Math.random() * width,
    y: Math.random() * height * 0.58,
    radius: 0.55 + Math.random() * 1.05,
    phase: Math.random() * Math.PI * 2,
    speed: 0.02 + Math.random() * 0.03,
  };
}

function drawCrystal(ctx, x, y, r, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  ctx.lineCap = "round";
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI) / 3;
    const dx = Math.cos(angle) * r;
    const dy = Math.sin(angle) * r;
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(dx, dy);
    ctx.stroke();
  }
  ctx.restore();
}

function SnowfallCanvas() {
  const canvasRef = useRef(null);
  const pointerXRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const targetFlakeCount = () => (width < 640 ? 44 : width < 1024 ? 72 : 98);
    const targetStarCount = () => (width < 640 ? 22 : 42);

    let flakes = Array.from({ length: targetFlakeCount() }, () =>
      createSnowflake(width, height, true)
    );
    let stars = Array.from({ length: targetStarCount() }, () =>
      createNightStar(width, height)
    );

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const desiredFlakes = targetFlakeCount();
      if (flakes.length < desiredFlakes) {
        for (let i = flakes.length; i < desiredFlakes; i++) {
          flakes.push(createSnowflake(width, height, true));
        }
      } else if (flakes.length > desiredFlakes) {
        flakes = flakes.slice(0, desiredFlakes);
      }

      stars = Array.from({ length: targetStarCount() }, () =>
        createNightStar(width, height)
      );
    };

    resize();

    const onPointerMove = (e) => {
      if (width <= 0) return;
      pointerXRef.current = (e.clientX / width - 0.5) * 0.7;
    };

    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const drawFrame = (tick) => {
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const alpha = reduceMotion
          ? 0.45
          : 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(tick * s.speed + s.phase));
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(226, 232, 240, ${alpha.toFixed(2)})`;
        ctx.fill();
      }

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        if (!reduceMotion) {
          f.y += f.speedY;
          f.x +=
            f.speedX +
            Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp +
            pointerXRef.current * (0.22 + f.depth * 0.48);

          if (f.y > height + 14) {
            flakes[i] = createSnowflake(width, height, false);
          } else if (f.x > width + 14) {
            f.x = -10;
          } else if (f.x < -14) {
            f.x = width + 10;
          }
        }

        if (f.isCrystal) {
          drawCrystal(
            ctx,
            f.x,
            f.y,
            f.radius,
            `rgba(186, 230, 253, ${f.opacity.toFixed(2)})`
          );
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = f.isGoldMote
            ? `rgba(253, 224, 71, ${f.opacity.toFixed(2)})`
            : `rgba(241, 248, 255, ${f.opacity.toFixed(2)})`;
          ctx.fill();
        }
      }
    };

    if (reduceMotion) {
      drawFrame(0);
      return () => {
        window.removeEventListener("resize", resize);
        window.removeEventListener("pointermove", onPointerMove);
      };
    }

    let rafId = 0;
    let tick = 0;
    const loop = () => {
      tick += 1;
      drawFrame(tick);
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return <canvas ref={canvasRef} className="msnow-canvas" aria-hidden="true" />;
}

function WinterStreetLamp() {
  return (
    <div className="msnow-streetlamp" aria-hidden="true">
      <div className="msnow-lamp-halo" />
      <div className="msnow-lamp-beam" />
      <svg
        className="msnow-lamp-svg"
        viewBox="0 0 150 520"
        preserveAspectRatio="xMidYMax meet"
      >
        <defs>
          <linearGradient id="msnow-lamp-glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="55%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>
          <linearGradient id="msnow-lamp-pole" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#162235" />
            <stop offset="55%" stopColor="#263852" />
            <stop offset="100%" stopColor="#111B2B" />
          </linearGradient>
        </defs>

        {/* Lamp post */}
        <rect x="70" y="96" width="8" height="424" fill="url(#msnow-lamp-pole)" />
        <rect x="64" y="92" width="20" height="7" rx="3" fill="#23344D" />
        <path d="M56 520 L92 520 L86 472 L62 472 Z" fill="url(#msnow-lamp-pole)" />
        <path d="M50 112 Q74 100 98 112" fill="none" stroke="#283C59" strokeWidth="3.5" strokeLinecap="round" />

        {/* Lantern housing & glowing warm bulb */}
        <polygon points="56,52 92,52 86,92 62,92" fill="url(#msnow-lamp-glass)" opacity="0.92" />
        <polygon points="56,52 92,52 86,92 62,92" fill="none" stroke="#182438" strokeWidth="3" />
        <line x1="74" y1="52" x2="74" y2="92" stroke="#182438" strokeWidth="2.5" />
        <circle cx="74" cy="70" r="8" fill="#FFFBEB" opacity="0.9" />

        {/* Lantern roof + snow cap */}
        <polygon points="50,52 98,52 74,28" fill="#1E2D45" />
        <circle cx="74" cy="24" r="4" fill="#293C59" />
        <path
          d="M52 46 Q62 36 74 32 Q86 36 96 46 Q89 52 81 48 Q73 53 65 48 Q58 51 52 46 Z"
          fill="#F8FAFC"
        />
      </svg>
    </div>
  );
}

/**
 * Gundukan salju organik + tetesan salju yang meleber ke bawah di atas huruf judul.
 */
function WordSnowCap({ variant = "top" }) {
  if (variant === "top") {
    return (
      <svg
        className="msnow-snowcap-svg"
        viewBox="0 0 320 44"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {/* Bayangan es biru lembut di bawah gundukan & tetesan */}
        <path
          d="M2,22 C10,12 24,10 38,14 C48,8 64,7 78,13 C90,7 108,8 122,14 C138,8 156,7 172,13 C188,8 206,9 220,14 C236,7 254,8 268,14 C282,9 298,10 308,16 C315,19 318,24 313,27 C308,29 305,24 300,25 C296,26 297,36 292,36 C287,36 287,25 280,25 C270,24 263,29 254,26 C249,25 247,38 241,38 C235,38 235,25 227,25 C215,24 205,29 194,25 C189,24 189,33 184,33 C179,33 179,24 170,24 C156,23 144,29 132,25 C126,23 124,39 118,39 C112,39 112,24 103,24 C90,24 80,29 68,25 C63,23 63,34 58,34 C53,34 53,24 44,24 C32,24 26,37 21,37 C16,37 16,25 8,26 C3,26 0,24 2,22 Z"
          fill="#BDDDFB"
        />
        {/* Lapisan salju putih tebal & lelehan utama */}
        <path
          d="M3,19 C11,9 25,7 38,11 C49,5 65,4 78,10 C91,4 108,5 122,11 C138,5 156,4 172,10 C188,5 206,6 220,11 C236,4 254,5 268,11 C282,6 298,7 308,13 C314,16 316,21 312,24 C307,26 304,21 299,22 C295,23 296,33 292,33 C288,33 288,22 280,22 C270,21 263,26 254,23 C249,22 247,35 241,35 C235,35 235,22 227,22 C215,21 205,26 194,22 C189,21 189,30 184,30 C179,30 179,21 170,21 C156,20 144,26 132,22 C126,20 124,36 118,36 C112,36 112,21 103,21 C90,21 80,26 68,22 C63,20 63,31 58,31 C53,31 53,21 44,21 C32,21 26,34 21,34 C16,34 16,22 8,23 C3,23 1,21 3,19 Z"
          fill="#FFFFFF"
        />
      </svg>
    );
  }

  return (
    <svg
      className="msnow-snowcap-svg"
      viewBox="0 0 320 44"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d="M2,22 C12,11 28,9 42,14 C56,7 74,7 90,13 C106,8 124,9 140,14 C156,7 174,8 190,14 C206,8 224,9 240,14 C256,7 274,8 290,14 C302,10 313,13 317,20 C319,24 315,27 310,25 C304,23 302,35 297,35 C292,35 292,24 283,24 C272,24 264,29 254,25 C249,23 247,39 241,39 C235,39 235,24 226,24 C213,24 202,29 191,25 C185,23 184,33 179,33 C174,33 174,24 164,24 C150,24 139,29 128,25 C122,23 120,38 114,38 C108,38 108,24 98,24 C86,24 76,29 66,25 C61,23 60,34 55,34 C50,34 50,24 41,24 C29,24 24,36 19,36 C14,36 14,25 7,25 C3,25 0,24 2,22 Z"
        fill="#BDDDFB"
      />
      <path
        d="M3,19 C13,8 28,6 42,11 C56,4 74,4 90,10 C106,5 124,6 140,11 C156,4 174,5 190,11 C206,5 224,6 240,11 C256,4 274,5 290,11 C301,7 312,10 316,17 C318,21 314,24 309,22 C303,20 301,32 297,32 C292,32 292,21 283,21 C272,21 264,26 254,22 C249,20 247,36 241,36 C235,36 235,21 226,21 C213,21 202,26 191,22 C185,20 184,30 179,30 C174,30 174,21 164,21 C150,21 139,26 128,22 C122,20 120,35 114,35 C108,35 108,21 98,21 C86,21 76,26 66,22 C61,20 60,31 55,31 C50,31 50,21 41,21 C29,21 24,33 19,33 C14,33 14,22 7,22 C3,22 1,21 3,19 Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}

export function MaintenancePage({ progress: progressProp } = {}) {
  const [reloading, setReloading] = useState(false);

  const hasControlledProgress =
    typeof progressProp === "number" && !Number.isNaN(progressProp);
  const progress = clampPercent(
    hasControlledProgress ? progressProp : MAINTENANCE_CONFIG.progress
  );

  const handleReload = () => {
    setReloading(true);
    window.location.reload();
  };

  return (
    <div className="msnow-root">
      <WinterStreetLamp />
      <SnowfallCanvas />

      <svg
        className="msnow-accent-mark msnow-accent-tr"
        width="34"
        height="14"
        viewBox="0 0 34 14"
        aria-hidden="true"
      >
        <line x1="2" y1="3" x2="32" y2="3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="12" y1="10" x2="32" y2="10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>

      <div className="msnow-hero">
        <header className="msnow-brand-row">
          <div className="msnow-brand">
            <CosmicxLogo size={20} color="#f8fafc" />
            <span className="msnow-brand-name">cosmicx Music</span>
          </div>
        </header>

        <main className="msnow-grid" aria-labelledby="msnow-heading">
          <section className="msnow-copy">
            <span className="msnow-eyebrow">
              <span className="msnow-eyebrow-dot" aria-hidden="true" />
              <span>Pemeliharaan Layanan</span>
            </span>

            <h1 id="msnow-heading" className="msnow-title">
              <span className="msnow-snow-line">
                <span className="msnow-snow-text">
                  Pemeliharaan
                  <span className="msnow-title-plus" aria-hidden="true">+</span>
                </span>
                <WordSnowCap variant="top" />
              </span>
              <br />
              <span className="msnow-snow-line">
                <span className="msnow-snow-text">Stream Lossless</span>
                <WordSnowCap variant="bottom" />
              </span>
            </h1>

            <p className="msnow-desc">
              Kami sedang meningkatkan kualitas dan stabilitas server{" "}
              <strong>Stream Lossless (FLAC)</strong> agar pemutaran musik tetap
              jernih tanpa gangguan. Mohon tunggu sebentar, layanan akan segera
              kembali normal.
            </p>

            <div
              className="msnow-progress-inline"
              aria-label="Progres pemeliharaan Stream Lossless"
            >
              <div className="msnow-progress-head">
                <span className="msnow-progress-label">
                  {MAINTENANCE_CONFIG.currentStage}
                </span>
                <span className="msnow-progress-pct">{progress}%</span>
              </div>

              <div
                className="msnow-track"
                role="progressbar"
                aria-label="Progres pemeliharaan Stream Lossless"
                aria-valuenow={progress}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <span
                  className="msnow-fill"
                  style={{ width: `${progress}%` }}
                />
              </div>

              <p className="msnow-eta">
                Estimasi selesai: {MAINTENANCE_CONFIG.eta}
              </p>
            </div>

            <button
              type="button"
              className={`msnow-pill-btn ${reloading ? "is-reloading" : ""}`}
              onClick={handleReload}
            >
              <RefreshCw aria-hidden="true" />
              <span>Muat Ulang</span>
            </button>
          </section>

          <div className="msnow-art-col">
            <img
              src="/christmas/iso-christmas-night.jpg"
              alt="Ilustrasi malam Natal isometrik pemeliharaan server Stream Lossless dengan pohon Natal dan lampu jalan"
              className="msnow-art-img"
              draggable="false"
            />
          </div>
        </main>

        <footer className="msnow-domain-row">
          <span className="msnow-domain">{MAINTENANCE_CONFIG.domain}</span>
        </footer>
      </div>
    </div>
  );
}
