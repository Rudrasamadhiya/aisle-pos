import { Platform, useWindowDimensions, type TextStyle } from "react-native";

/** Widest the content column grows on a desktop browser or tablet. */
export const MAX_CONTENT_W = 1120;

/**
 * Screen-size facts for responsive layouts. On a phone `content === width`
 * and nothing changes; on a laptop browser pages centre a column of
 * `content` px and lay products out in more columns.
 */
export function useLayout() {
  const { width } = useWindowDimensions();
  const content = Math.min(width, MAX_CONTENT_W);
  const wide = width >= 900;
  const columns = content >= 1000 ? 5 : content >= 760 ? 4 : content >= 560 ? 3 : 2;
  return { width, content, wide, columns };
}

/** Style for a page's outer column: full width on phones, centred on desktop. */
export const centred = { width: "100%", maxWidth: MAX_CONTENT_W, alignSelf: "center" } as const;

/**
 * Browsers draw their own focus ring around a focused <input>. Text fields
 * here show focus with their container's border instead, so drop the ring.
 */
export const noFocusRing = (Platform.OS === "web" ? { outlineStyle: "none" } : {}) as TextStyle;
