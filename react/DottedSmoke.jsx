"use client";

/**
 * AnimateBox.dev — Dotted Smoke (React)
 * https://animatebox.dev
 *
 * Ambient Bayer-dithered smoke field. Client component — mount as a full-bleed
 * background host. © AnimateBox.dev — free / licensed use per product terms.
 */

import { useEffect, useRef } from "react";
import { createDottedSmoke } from "./dotted-smoke.js";
import "./DottedSmoke.css";

/**
 * @param {{
 *   color?: string,
 *   opacity?: number,
 *   dotSpacing?: number,
 *   smokeSize?: number,
 *   speed?: number,
 *   resolutionScale?: number,
 *   background?: string,
 *   className?: string,
 * }} props
 */
export function DottedSmoke({
  color = "#ffffff",
  opacity = 0.16,
  dotSpacing = 4,
  smokeSize = 350,
  speed = 1,
  resolutionScale = 0.5,
  background = "#0b0b0c",
  className = "",
} = {}) {
  const rootRef = useRef(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;

    const instance = createDottedSmoke(root, {
      color,
      opacity,
      dotSpacing,
      smokeSize,
      speed,
      resolutionScale,
      background,
    });

    return () => {
      instance.destroy();
    };
  }, [color, opacity, dotSpacing, smokeSize, speed, resolutionScale, background]);

  const classes = ["ab-dotted-smoke", className].filter(Boolean).join(" ");

  return <div ref={rootRef} className={classes} />;
}

export default DottedSmoke;
