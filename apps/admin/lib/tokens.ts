"use client";
import { useEffect, useState } from "react";

const NAMES = ["data-1", "data-2", "data-3", "data-4", "data-5", "data-6", "ink", "ink-muted", "ink-faint", "border", "surface", "raised", "primary", "accent", "warning", "danger", "success"] as const;
export type TokenName = (typeof NAMES)[number];
type Palette = Record<TokenName, string>;

const FALLBACK: Palette = {
  "data-1": "#199e70",
  "data-2": "#3987e5",
  "data-3": "#d95926",
  "data-4": "#9085e9",
  "data-5": "#c98500",
  "data-6": "#d55181",
  ink: "#edefef",
  "ink-muted": "#919b98",
  "ink-faint": "#626c69",
  border: "#1f2526",
  surface: "#0c0f10",
  raised: "#121617",
  primary: "#34d399",
  accent: "#a3e635",
  warning: "#fbbf24",
  danger: "#fb7185",
  success: "#34d399",
};

/**
 * Resolve design tokens to concrete colours for chart libraries (SVG
 * attributes cannot reliably take `var()`). Re-reads when the theme changes,
 * so light and dark each get their own validated steps.
 */
export function usePalette(): Palette {
  const [palette, setPalette] = useState<Palette>(FALLBACK);
  useEffect(() => {
    const read = () => {
      const cs = getComputedStyle(document.documentElement);
      const next = { ...FALLBACK };
      for (const n of NAMES) {
        const v = cs.getPropertyValue(`--c-${n}`).trim();
        if (v) next[n] = `rgb(${v.split(/\s+/).join(" ")})`;
      }
      setPalette(next);
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return palette;
}
