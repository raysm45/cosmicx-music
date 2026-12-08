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
  const isCrystal = Math.random() < 0.16;
  const isGoldSpark = !isCrystal && Math.random() < 0.08;
  return {
    x: Math.random() * width,
    y: initial ? Math.random() * height : -14 - Math.random() * 36,
    radius: isCrystal ? 2.8 + depth * 2.4 : 1.4 + depth * 2.4,
    speedY: 0.36 + depth * 0.95,
    speedX: (Math.random() - 0.5) * 0.32,
    swayAmp: 0.22 + depth * 0.45,
    swayFreq: 0.008 + Math.random() * 0.012,
    phase: Math.random() * Math.PI * 2,
    opacity: isCrystal ? 0.32 + depth * 0.36 : 0.28 + depth * 0.44,
    depth,
    isCrystal,
    isGoldSpark,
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

    const targetCount = () => (width < 640 ? 34 : width < 1024 ? 56 : 78);

    let flakes = Array.from({ length: targetCount() }, () =>
      createSnowflake(width, height, true)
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

      const desired = targetCount();
      if (flakes.length < desired) {
        for (let i = flakes.length; i < desired; i++) {
          flakes.push(createSnowflake(width, height, true));
        }
      } else if (flakes.length > desired) {
        flakes = flakes.slice(0, desired);
      }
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

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        if (!reduceMotion) {
          f.y += f.speedY;
          f.x +=
            f.speedX +
            Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp +
            pointerXRef.current * (0.2 + f.depth * 0.45);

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
            `rgba(147, 197, 253, ${f.opacity.toFixed(2)})`
          );
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = f.isGoldSpark
            ? `rgba(245, 158, 11, ${(f.opacity * 0.65).toFixed(2)})`
            : `rgba(147, 197, 253, ${f.opacity.toFixed(2)})`;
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

      <svg
        className="msnow-accent-mark msnow-accent-bl"
        width="20"
        height="28"
        viewBox="0 0 20 28"
        aria-hidden="true"
      >
        <line x1="3" y1="12" x2="10" y2="3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="3" y1="20" x2="14" y2="6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <line x1="7" y1="25" x2="16" y2="14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>

      <div className="msnow-hero">
        <header className="msnow-brand-row">
          <div className="msnow-brand">
            <CosmicxLogo size={20} color="#222e3a" />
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
              Pemeliharaan
              <span className="msnow-title-plus" aria-hidden="true">+</span>
              <br />
              Stream Lossless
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
              src="/christmas/iso-christmas-maintenance.jpg"
              alt="Ilustrasi isometrik pemeliharaan server Stream Lossless bernuansa Natal dan salju"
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
