/**
 * AnimateBox.dev — Dotted Smoke (HTML/JS)
 * https://animatebox.dev
 *
 * Canvas 2D ambient field: value-noise fBm + domain warp + Bayer 4×4
 * dither, sampled on a sparse grid so the smoke reads as drifting dots.
 * Zero dependencies.
 *
 * © AnimateBox.dev — free / licensed use per product terms.
 */

const BAYER_4X4 = [
  0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5,
];

const FBM_LAYERS = [
  { frequency: 1, weight: 0.55 },
  { frequency: 2.1, weight: 0.3 },
  { frequency: 4.3, weight: 0.15 },
];

const DEFAULTS = {
  /** Dot fill color (hex or rgb/rgba) */
  color: "#ffffff",
  /** Canvas CSS opacity (0–1) */
  opacity: 0.16,
  /** Dot grid spacing in CSS pixels */
  dotSpacing: 4,
  /** Approximate smoke patch feature size in CSS pixels */
  smokeSize: 350,
  /** Multiplier for noise time drift */
  speed: 1,
  /** Backing buffer scale vs host CSS size (0.5 ≈ half resolution) */
  resolutionScale: 0.5,
  /** Host background (solid) */
  background: "#0b0b0c",
};

function clamp01(n) {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function smoothstep(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Deterministic 0..1 hash for integer lattice points. */
function hash2(ix, iy) {
  let n = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);
  const v00 = hash2(x0, y0);
  const v10 = hash2(x0 + 1, y0);
  const v01 = hash2(x0, y0 + 1);
  const v11 = hash2(x0 + 1, y0 + 1);
  const a = v00 + (v10 - v00) * fx;
  const b = v01 + (v11 - v01) * fx;
  return a + (b - a) * fy;
}

function fbm(x, y) {
  let sum = 0;
  for (let i = 0; i < FBM_LAYERS.length; i += 1) {
    const { frequency, weight } = FBM_LAYERS[i];
    sum += valueNoise(x * frequency, y * frequency) * weight;
  }
  return sum;
}

function bayerThreshold(x, y) {
  const i = ((y & 3) << 2) + (x & 3);
  return (BAYER_4X4[i] + 0.5) / 16;
}

function parseColor(color) {
  if (typeof color !== "string") return { r: 255, g: 255, b: 255 };
  const c = color.trim();

  if (c[0] === "#") {
    const hex = c.slice(1);
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : hex.length >= 6
          ? hex.slice(0, 6)
          : hex.padEnd(6, "0");
    const n = Number.parseInt(full, 16);
    if (Number.isNaN(n)) return { r: 255, g: 255, b: 255 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  const m = c.match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/i);
  if (m) {
    return {
      r: Math.round(Number(m[1])),
      g: Math.round(Number(m[2])),
      b: Math.round(Number(m[3])),
    };
  }

  return { r: 255, g: 255, b: 255 };
}

function isTouchDevice() {
  return (
    (typeof window !== "undefined" && "ontouchstart" in window) ||
    (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0)
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
}

/**
 * @param {HTMLElement | string} target Host element or selector
 * @param {Partial<typeof DEFAULTS>} options
 * @returns {{ destroy: () => void; setOptions: (next: object) => void }}
 */
function createDottedSmoke(target, options = {}) {
  const root =
    typeof target === "string" ? document.querySelector(target) : target;
  if (!root) throw new Error("createDottedSmoke: root element not found");

  const opts = { ...DEFAULTS, ...options };
  const state = { ...opts };

  root.classList.add("ab-dotted-smoke");
  root.dataset.animatebox = "dotted-smoke";
  root.dataset.abBrand = "AnimateBox.dev";
  root.setAttribute("aria-hidden", "true");
  root.style.setProperty("--ab-ds-bg", state.background);
  root.style.setProperty("--ab-ds-opacity", String(state.opacity));

  const canvas = document.createElement("canvas");
  canvas.className = "ab-dotted-smoke__canvas";
  root.appendChild(canvas);

  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) {
    canvas.remove();
    throw new Error("createDottedSmoke: 2D context unavailable");
  }

  canvas.style.imageRendering = "pixelated";

  let disposed = false;
  let rafId = 0;
  let scrollPaused = false;
  let scrollResumeTimer = 0;
  let lastFrameAt = 0;
  let cssW = 0;
  let cssH = 0;
  let bufW = 0;
  let bufH = 0;
  let imageData = null;
  const startMs = performance.now();
  const reduced = prefersReducedMotion();
  const targetFps = isTouchDevice() ? 6 : 12;
  const frameInterval = 1000 / targetFps;

  function resize() {
    const rect = root.getBoundingClientRect();
    const nextW = Math.max(1, Math.floor(rect.width));
    const nextH = Math.max(1, Math.floor(rect.height));
    if (nextW === cssW && nextH === cssH && imageData) return;

    cssW = nextW;
    cssH = nextH;
    const scale = Math.min(
      1,
      Math.max(0.25, Number(state.resolutionScale) || 0.5),
    );
    bufW = Math.max(1, Math.floor(cssW * scale));
    bufH = Math.max(1, Math.floor(cssH * scale));

    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.width = bufW;
    canvas.height = bufH;
    imageData = ctx.createImageData(bufW, bufH);
  }

  function paint(timeSec) {
    if (!imageData) return;

    const data = imageData.data;
    data.fill(0);

    const scale = bufW / cssW;
    const spacing = Math.max(1, Number(state.dotSpacing) || 4);
    const step = Math.max(1, Math.round(spacing * scale));
    const smoke = Math.max(40, Number(state.smokeSize) || 350);
    const speed = Number.isFinite(state.speed) ? state.speed : 1;
    const t = timeSec * speed;
    const { r, g, b } = parseColor(state.color);

    for (let y = 0; y < bufH; y += step) {
      const v = y / scale / smoke;
      for (let x = 0; x < bufW; x += step) {
        const u = x / scale / smoke;

        const q = fbm(u + t * 0.02, v - t * 0.015);
        const value = fbm(u + q * 1.6 - t * 0.01, v + q * 1.6 + t * 0.012);
        const threshold = bayerThreshold(x, y);

        if ((value - 0.42) * 2 > threshold) {
          const idx = (y * bufW + x) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }

  function frame(now) {
    if (disposed) return;
    rafId = 0;

    if (document.hidden || scrollPaused) {
      return;
    }

    if (now - lastFrameAt < frameInterval) {
      schedule();
      return;
    }

    lastFrameAt = now;
    paint((now - startMs) / 1000);
    schedule();
  }

  function schedule() {
    if (disposed || reduced || document.hidden || scrollPaused) return;
    if (rafId) return;
    rafId = window.requestAnimationFrame(frame);
  }

  function onVisibility() {
    if (document.hidden) {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    lastFrameAt = 0;
    schedule();
  }

  function onScroll() {
    scrollPaused = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    window.clearTimeout(scrollResumeTimer);
    scrollResumeTimer = window.setTimeout(() => {
      scrollPaused = false;
      lastFrameAt = 0;
      schedule();
    }, 250);
  }

  function onResize() {
    resize();
    const elapsed = (performance.now() - startMs) / 1000;
    paint(reduced ? 0 : elapsed);
    if (!reduced) schedule();
  }

  resize();
  paint(0);

  const ro = new ResizeObserver(onResize);
  ro.observe(root);

  if (!reduced) {
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  return {
    setOptions(next = {}) {
      if (disposed) return;
      Object.assign(state, next);
      if (typeof next.background === "string") {
        root.style.setProperty("--ab-ds-bg", state.background);
      }
      if (typeof next.opacity === "number") {
        root.style.setProperty("--ab-ds-opacity", String(state.opacity));
      }
      if (
        typeof next.resolutionScale === "number" ||
        typeof next.dotSpacing === "number" ||
        typeof next.smokeSize === "number" ||
        typeof next.color === "string" ||
        typeof next.speed === "number"
      ) {
        cssW = 0;
        cssH = 0;
        onResize();
      } else if (reduced) {
        paint(0);
      }
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = 0;
      window.clearTimeout(scrollResumeTimer);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("scroll", onScroll);
      canvas.remove();
      root.classList.remove("ab-dotted-smoke");
      delete root.dataset.animatebox;
      delete root.dataset.abBrand;
      root.removeAttribute("aria-hidden");
      root.style.removeProperty("--ab-ds-bg");
      root.style.removeProperty("--ab-ds-opacity");
    },
  };
}

/* Classic script — works under file:// (ES modules do not). */
globalThis.createDottedSmoke = createDottedSmoke;
globalThis.dottedSmokeDefaults = DEFAULTS;
