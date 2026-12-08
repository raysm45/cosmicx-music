import React, { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { AnimatedLogo } from "../lib/brand.jsx";
import "../styles/maintenance-snow.css";

/**
 * Konfigurasi status pemeliharaan Stream Lossless.
 * Ubah angka progres, tahap aktif, atau estimasi di bawah ini kapan saja.
 */
export const MAINTENANCE_CONFIG = {
  progress: 50,
  currentStage: "Optimalisasi server & buffer Stream Lossless",
  eta: "No ETA",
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
    radius: isCrystal
      ? 2.8 + depth * 2.5
      : isGoldMote
      ? 1.1 + depth * 1.4
      : 1.1 + depth * 2.4,
    speedY: isGoldMote ? 0.28 + depth * 0.55 : 0.4 + depth * 1.05,
    speedX: (Math.random() - 0.5) * 0.34,
    swayAmp: 0.25 + depth * 0.48,
    swayFreq: 0.008 + Math.random() * 0.012,
    phase: Math.random() * Math.PI * 2,
    opacity: isCrystal
      ? 0.35 + depth * 0.42
      : isGoldMote
      ? 0.3 + depth * 0.45
      : 0.3 + depth * 0.58,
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

/**
 * Lampu jalan musim dingin dalam satu koordinat SVG terpadu
 * sehingga pancaran cahaya tepat di tengah lentera dan menyentuh salju di tanah.
 */
function WinterStreetLamp() {
  return (
    <div className="msnow-streetlamp" aria-hidden="true">
      <svg
        className="msnow-lamp-svg"
        viewBox="0 0 260 560"
        preserveAspectRatio="xMidYMax meet"
      >
        <defs>
          <filter id="msnow-beam-blur" x="-40%" y="-10%" width="180%" height="130%">
            <feGaussianBlur stdDeviation="10" />
          </filter>
          <radialGradient id="msnow-halo-grad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.46" />
            <stop offset="35%" stopColor="#FBBF24" stopOpacity="0.22" />
            <stop offset="70%" stopColor="#F59E0B" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="msnow-cone-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FDE047" stopOpacity="0.28" />
            <stop offset="50%" stopColor="#FBBF24" stopOpacity="0.1" />
            <stop offset="85%" stopColor="#F59E0B" stopOpacity="0.03" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="msnow-ground-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FDE68A" stopOpacity="0.32" />
            <stop offset="55%" stopColor="#FBBF24" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#FBBF24" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="msnow-lamp-glass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FEF9C3" />
            <stop offset="55%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>
          <linearGradient id="msnow-lamp-pole" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#131E30" />
            <stop offset="50%" stopColor="#273A56" />
            <stop offset="100%" stopColor="#0E1726" />
          </linearGradient>
        </defs>

        {/* Pancaran cahaya lentera ke bawah */}
        <path
          d="M108,116 L132,116 L236,548 L4,548 Z"
          fill="url(#msnow-cone-grad)"
          filter="url(#msnow-beam-blur)"
        />
        <circle cx="120" cy="96" r="88" fill="url(#msnow-halo-grad)" />

        {/* Gundukan salju & pantulan cahaya di dasar tanah */}
        <path
          d="M0,560 L0,544 Q42,533 88,541 Q122,535 164,542 Q208,537 260,546 L260,560 Z"
          fill="#1A2C46"
          opacity="0.7"
        />
        <ellipse cx="120" cy="548" rx="94" ry="13" fill="url(#msnow-ground-glow)" />

        {/* Tiang besi klasik terpusat di x = 120 */}
        <rect x="116" y="122" width="8" height="416" fill="url(#msnow-lamp-pole)" />
        <path d="M104 548 L136 548 L130 500 L110 500 Z" fill="url(#msnow-lamp-pole)" />
        <rect x="108" y="496" width="24" height="6" rx="3" fill="#23344D" />
        <rect x="111" y="118" width="18" height="7" rx="3" fill="#23344D" />
        <path
          d="M98 138 Q120 124 142 138"
          fill="none"
          stroke="#283C59"
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* Lentera & bohlam hangat */}
        <polygon
          points="102,76 138,76 132,118 108,118"
          fill="url(#msnow-lamp-glass)"
          opacity="0.94"
        />
        <polygon
          points="102,76 138,76 132,118 108,118"
          fill="none"
          stroke="#182438"
          strokeWidth="3"
        />
        <line x1="120" y1="76" x2="120" y2="118" stroke="#182438" strokeWidth="2.5" />
        <circle cx="120" cy="96" r="9" fill="#FFFBEB" opacity="0.95" />

        {/* Atap lentera + tumpukan salju */}
        <polygon points="96,76 144,76 120,52" fill="#1E2D45" />
        <circle cx="120" cy="48" r="4" fill="#293C59" />
        <path
          d="M98 70 Q108 60 120 56 Q132 60 142 70 Q135 76 127 72 Q120 77 112 72 Q105 75 98 70 Z"
          fill="#F8FAFC"
        />
      </svg>
    </div>
  );
}

/**
 * Menempelkan gundukan salju dan lelehan tepat di kontur atas tiap huruf judul
 * berdasarkan pemindaian pixel glyph aktual sehingga tidak ada salju yang mengambang.
 */
function SnowCappedTitle() {
  const wrapRef = useRef(null);
  const snowCanvasRef = useRef(null);
  const charRefs = useRef([]);
  const probeRefs = useRef([]);

  const paintSnow = useCallback(() => {
    const wrap = wrapRef.current;
    const canvas = snowCanvasRef.current;
    if (!wrap || !canvas) return;

    const wrapRect = wrap.getBoundingClientRect();
    if (!wrapRect.width || !wrapRect.height) return;

    const PAD_X = 16;
    const PAD_Y = 24;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvasW = Math.ceil(wrapRect.width + PAD_X * 2);
    const canvasH = Math.ceil(wrapRect.height + PAD_Y * 2);

    canvas.width = Math.floor(canvasW * dpr);
    canvas.height = Math.floor(canvasH * dpr);
    canvas.style.width = `${canvasW}px`;
    canvas.style.height = `${canvasH}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvasW, canvasH);

    const scratch = document.createElement("canvas");
    const sctx = scratch.getContext("2d", { willReadFrequently: true });
    if (!sctx) return;

    const probes = probeRefs.current;
    const charEntries = charRefs.current;

    for (let idx = 0; idx < charEntries.length; idx++) {
      const entry = charEntries[idx];
      if (!entry || !entry.el) continue;

      const { el, lineIdx, ch } = entry;
      const probeEl = probes[lineIdx];
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;

      const cs = window.getComputedStyle(el);
      const fontSize = parseFloat(cs.fontSize) || 40;
      const probeRect = probeEl ? probeEl.getBoundingClientRect() : null;
      const baselineInEl = probeRect
        ? probeRect.bottom - rect.top
        : rect.height * 0.78;

      const S_PAD_X = 10;
      const S_PAD_Y = 20;
      const sw = Math.ceil(rect.width + S_PAD_X * 2);
      const sh = Math.ceil(rect.height + S_PAD_Y * 2);
      scratch.width = sw;
      scratch.height = sh;

      sctx.clearRect(0, 0, sw, sh);
      sctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      sctx.textAlign = "left";
      sctx.textBaseline = "alphabetic";
      sctx.fillStyle = "#ffffff";
      sctx.fillText(ch, S_PAD_X, S_PAD_Y + baselineInEl);

      const img = sctx.getImageData(0, 0, sw, sh).data;
      const topY = new Float32Array(sw).fill(-1);

      const minGlyphHeightAboveBaseline = fontSize * 0.24;
      for (let x = 0; x < sw; x++) {
        for (let y = 0; y < sh; y++) {
          if (img[(y * sw + x) * 4 + 3] > 96) {
            const glyphRise = S_PAD_Y + baselineInEl - y;
            if (glyphRise >= minGlyphHeightAboveBaseline) {
              topY[x] = y;
            }
            break;
          }
        }
      }

      // Pisahkan menjadi segmen kontinyu jika ada celah atau lonjakan tinggi tajam (mis. h, t, +)
      const jumpThreshold = Math.max(3.5, fontSize * 0.11);
      const segments = [];
      let segStart = -1;

      for (let x = 0; x < sw; x++) {
        if (topY[x] >= 0) {
          if (segStart < 0) {
            segStart = x;
          } else if (Math.abs(topY[x] - topY[x - 1]) > jumpThreshold) {
            if (x - segStart >= 3) segments.push([segStart, x - 1]);
            segStart = x;
          }
        } else if (segStart >= 0) {
          if (x - segStart >= 3) segments.push([segStart, x - 1]);
          segStart = -1;
        }
      }
      if (segStart >= 0 && sw - segStart >= 3) {
        segments.push([segStart, sw - 1]);
      }

      const originX = rect.left - wrapRect.left + PAD_X - S_PAD_X;
      const originY = rect.top - wrapRect.top + PAD_Y - S_PAD_Y;

      for (let s = 0; s < segments.length; s++) {
        const [x0, x1] = segments[s];
        const len = x1 - x0 + 1;
        if (len < 3) continue;

        const smoothY = new Float32Array(len);
        for (let i = 0; i < len; i++) {
          let sum = 0;
          let count = 0;
          for (let k = -1; k <= 1; k++) {
            const xi = i + k;
            if (xi >= 0 && xi < len) {
              sum += topY[x0 + xi];
              count++;
            }
          }
          smoothY[i] = sum / count;
        }

        const upperPts = [];
        const lowerShadowPts = [];
        const lowerWhitePts = [];

        const seed = (idx * 17 + s * 31) % 97;
        const dripCenterA = 0.28 + ((seed % 19) / 100);
        const dripCenterB = 0.72 - (((seed * 3) % 17) / 100);
        const hasSecondDrip = len > fontSize * 0.36;

        for (let i = 0; i < len; i++) {
          const u = len > 1 ? i / (len - 1) : 0.5;
          const basePx = originX + x0 + i;
          const surfaceY = originY + smoothY[i];

          // Gundukan salju menempel langsung di atas kontur huruf
          const dome = Math.pow(Math.sin(Math.PI * u), 0.55);
          const puff = 1 + 0.2 * Math.sin(u * Math.PI * 2 + seed);
          const moundH = Math.max(2.2, fontSize * 0.095 * dome * puff);

          // Tetesan salju meleber ke bawah menempel erat pada huruf
          const baseGrip = Math.max(1.8, fontSize * 0.036);
          const dA = Math.exp(-Math.pow((u - dripCenterA) / 0.14, 2));
          const dB = hasSecondDrip
            ? Math.exp(-Math.pow((u - dripCenterB) / 0.12, 2))
            : 0;
          const dripLen =
            len >= fontSize * 0.2
              ? fontSize * (0.095 * dA + 0.075 * dB)
              : fontSize * 0.045 * dA;

          const shadowOffset = Math.max(1.3, fontSize * 0.025);

          upperPts.push([basePx, surfaceY - moundH]);
          lowerShadowPts.push([basePx, surfaceY + baseGrip + dripLen]);
          lowerWhitePts.push([
            basePx,
            surfaceY + Math.max(0.8, baseGrip + dripLen - shadowOffset),
          ]);
        }

        // Lapisan 1: Bayangan es biru lembut + drop shadow di bawah gundukan
        ctx.save();
        ctx.shadowColor = "rgba(3, 8, 18, 0.72)";
        ctx.shadowBlur = 3;
        ctx.shadowOffsetY = 2;
        ctx.fillStyle = "#BDDDFB";
        ctx.beginPath();
        ctx.moveTo(upperPts[0][0] - 0.8, originY + smoothY[0] + 1);
        for (let i = 0; i < len; i++) {
          ctx.lineTo(upperPts[i][0], upperPts[i][1]);
        }
        ctx.lineTo(upperPts[len - 1][0] + 0.8, originY + smoothY[len - 1] + 1);
        for (let i = len - 1; i >= 0; i--) {
          ctx.lineTo(lowerShadowPts[i][0], lowerShadowPts[i][1]);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Lapisan 2: Salju putih cerah di bagian atas & lelehan
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.moveTo(upperPts[0][0] - 0.6, originY + smoothY[0] + 0.5);
        for (let i = 0; i < len; i++) {
          ctx.lineTo(upperPts[i][0], upperPts[i][1]);
        }
        ctx.lineTo(upperPts[len - 1][0] + 0.6, originY + smoothY[len - 1] + 0.5);
        for (let i = len - 1; i >= 0; i--) {
          ctx.lineTo(lowerWhitePts[i][0], lowerWhitePts[i][1]);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const schedulePaint = () => {
      if (!alive) return;
      window.requestAnimationFrame(paintSnow);
    };

    schedulePaint();
    document.fonts?.ready?.then(schedulePaint);

    const wrap = wrapRef.current;
    let ro = null;
    if (wrap && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(schedulePaint);
      ro.observe(wrap);
    }
    window.addEventListener("resize", schedulePaint);

    return () => {
      alive = false;
      ro?.disconnect();
      window.removeEventListener("resize", schedulePaint);
    };
  }, [paintSnow]);

  charRefs.current = [];
  let charCounter = 0;

  const renderWord = (word, lineIdx, extraClass = "") =>
    Array.from(word).map((ch) => {
      const idx = charCounter++;
      return (
        <span
          key={`${lineIdx}-${idx}`}
          className={`msnow-ch ${extraClass}`.trim()}
          ref={(el) => {
            charRefs.current[idx] = el ? { el, lineIdx, ch } : null;
          }}
        >
          {ch}
        </span>
      );
    });

  return (
    <div className="msnow-title-wrap" ref={wrapRef}>
      <canvas
        ref={snowCanvasRef}
        className="msnow-title-snow-canvas"
        aria-hidden="true"
      />
      <h1 id="msnow-heading" className="msnow-title">
        <span className="msnow-line">
          <span
            className="msnow-baseline-probe"
            data-probe="0"
            ref={(el) => {
              probeRefs.current[0] = el;
            }}
            aria-hidden="true"
          />
          {renderWord("Pemeliharaan", 0)}
          {renderWord("+", 0, "msnow-title-plus")}
        </span>
        <br />
        <span className="msnow-line">
          <span
            className="msnow-baseline-probe"
            data-probe="1"
            ref={(el) => {
              probeRefs.current[1] = el;
            }}
            aria-hidden="true"
          />
          {renderWord("Stream", 1)}
          <span className="msnow-space" aria-hidden="true">
            {" "}
          </span>
          {renderWord("Lossless", 1)}
        </span>
      </h1>
    </div>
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

      <header className="msnow-corner-brand">
        <AnimatedLogo size={26} color="#f8fafc" />
        <span className="msnow-brand-name">cosmicx</span>
      </header>

      <svg
        className="msnow-accent-mark msnow-accent-tr"
        width="34"
        height="14"
        viewBox="0 0 34 14"
        aria-hidden="true"
      >
        <line
          x1="2"
          y1="3"
          x2="32"
          y2="3"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        <line
          x1="12"
          y1="10"
          x2="32"
          y2="10"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>

      <div className="msnow-hero">
        <main className="msnow-grid" aria-labelledby="msnow-heading">
          <section className="msnow-copy">
            <span className="msnow-eyebrow">
              <span className="msnow-eyebrow-dot" aria-hidden="true" />
              <span>Pemeliharaan Layanan</span>
            </span>

            <SnowCappedTitle />

            <p className="msnow-desc">
              Kami sedang meningkatkan kualitas dan stabilitas server{" "}
              <strong>Stream Lossless</strong> agar pemutaran musik tetap jernih
              tanpa gangguan. Mohon tunggu sebentar, layanan akan segera kembali
              normal.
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
