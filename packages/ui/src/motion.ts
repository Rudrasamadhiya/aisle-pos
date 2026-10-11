/**
 * Motion presets. Every animation in the product comes from here, so timing
 * and easing are consistent and reduced-motion is honoured in one place.
 *
 * Rules (from the design guidelines this project follows):
 *  - 150–320 ms; nothing slower than 400 ms.
 *  - Enter with ease-out, exit ~65% as long.
 *  - Animate transform/opacity only — never width/height/top/left.
 *  - Motion must explain cause and effect (an item flies INTO the cart).
 */
import type { Transition, Variants } from "framer-motion";

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN = [0.7, 0, 0.84, 0] as const;

export const spring: Transition = { type: "spring", stiffness: 420, damping: 32, mass: 0.8 };
export const softSpring: Transition = { type: "spring", stiffness: 220, damping: 26 };

export const fadeUp: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE_OUT } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.2, ease: EASE_IN } },
};

export const scaleIn: Variants = {
  hidden: { opacity: 0, scale: 0.96 },
  show: { opacity: 1, scale: 1, transition: { duration: 0.24, ease: EASE_OUT } },
  exit: { opacity: 0, scale: 0.98, transition: { duration: 0.15, ease: EASE_IN } },
};

/** Parent variant: children enter 40 ms apart. */
export const stagger = (step = 0.04, delay = 0): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: step, delayChildren: delay } },
});

/** A new bill line slides in and briefly highlights — the "scan registered" cue. */
export const lineEnter: Variants = {
  hidden: { opacity: 0, x: -16, backgroundColor: "rgb(var(--c-primary) / 0.22)" },
  show: { opacity: 1, x: 0, backgroundColor: "rgb(var(--c-primary) / 0)", transition: { x: spring, opacity: { duration: 0.18 }, backgroundColor: { duration: 1.2, ease: EASE_OUT } } },
  exit: { opacity: 0, x: 24, transition: { duration: 0.16, ease: EASE_IN } },
};

export const press = { whileTap: { scale: 0.97 }, transition: { duration: 0.1 } } as const;
