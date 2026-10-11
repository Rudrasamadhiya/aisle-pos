/**
 * Shared Tailwind preset. Each app adds its own `content` globs and fonts;
 * colours, radii, motion and z-index come from here so the three surfaces
 * cannot drift apart.
 */
const token = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["selector", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: token("bg"),
        surface: token("surface"),
        raised: token("raised"),
        sunken: token("sunken"),
        border: token("border"),
        ink: { DEFAULT: token("ink"), muted: token("ink-muted"), faint: token("ink-faint") },
        primary: { DEFAULT: token("primary"), hover: token("primary-hover"), on: token("on-primary") },
        accent: { DEFAULT: token("accent"), soft: token("accent-soft") },
        highlight: token("highlight"),
        ring: token("ring"),
        success: token("success"),
        warning: token("warning"),
        danger: token("danger"),
        info: token("info"),
        data: { 1: token("data-1"), 2: token("data-2"), 3: token("data-3"), 4: token("data-4"), 5: token("data-5"), 6: token("data-6") },
      },
      borderRadius: {
        sm: "var(--radius-sm)",
        md: "var(--radius-md)",
        lg: "var(--radius-lg)",
        xl: "var(--radius-xl)",
      },
      fontFamily: {
        display: ["var(--font-display)", "system-ui", "sans-serif"],
        sans: ["var(--font-body)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      transitionTimingFunction: { out: "var(--ease-out)", in: "var(--ease-in)" },
      transitionDuration: { fast: "150ms", base: "220ms", slow: "320ms" },
      // A defined z-index scale instead of z-[9999] whack-a-mole.
      zIndex: { base: "0", raised: "10", sticky: "20", overlay: "40", modal: "50", toast: "60", tooltip: "70" },
      boxShadow: {
        lift: "0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 8px 24px -12px rgb(0 0 0 / 0.5)",
        glow: "0 0 0 1px rgb(var(--c-primary) / 0.35), 0 8px 32px -8px rgb(var(--c-primary) / 0.45)",
        soft: "0 1px 2px rgb(16 24 20 / 0.04), 0 4px 16px -4px rgb(16 24 20 / 0.08)",
      },
      keyframes: {
        "pulse-ring": { "0%": { transform: "scale(0.8)", opacity: "0.7" }, "100%": { transform: "scale(2.4)", opacity: "0" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: {
        "pulse-ring": "pulse-ring 1.6s var(--ease-out) infinite",
        "fade-in": "fade-in 220ms var(--ease-out)",
      },
    },
  },
  plugins: [],
};
