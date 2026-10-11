"use client";
import { useEffect, useRef } from "react";

export type HotkeyMap = Record<string, (e: KeyboardEvent) => void>;

/**
 * Global function-key shortcuts. Keys are matched as e.g. "F2", "ctrl+Enter",
 * "Escape". Handlers are kept in a ref so callers can pass a fresh object
 * every render without re-binding the listener.
 */
export function useHotkeys(map: HotkeyMap, enabled = true) {
  const ref = useRef(map);
  ref.current = map;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const combo = `${e.ctrlKey || e.metaKey ? "ctrl+" : ""}${e.shiftKey && e.key.length > 1 ? "shift+" : ""}${e.key}`;
      const fn = ref.current[combo] ?? ref.current[e.key];
      if (fn) {
        e.preventDefault();
        fn(e);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}
