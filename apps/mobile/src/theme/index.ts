/**
 * Aisle shopper theme — the "shop" surface of the shared design system.
 * Light-first, fresh grocery feel; a matching dark palette. Every text /
 * background pair was chosen for WCAG AA. Components use these tokens only,
 * never raw hex.
 */
import { useColorScheme } from "react-native";

const light = {
  bg: "#F6FAF7",
  surface: "#FFFFFF",
  raised: "#F0F6F2",
  sunken: "#E8F0EB",
  border: "#DDE8E1",
  ink: "#0B1F17",
  inkMuted: "#4B5C54",
  inkFaint: "#788A82",
  primary: "#047857", // 5.5:1 with white
  primaryPressed: "#065F46",
  onPrimary: "#FFFFFF",
  primarySoft: "#D1FAE5",
  accent: "#B45309", // savings / offers
  accentSoft: "#FEF3C7",
  highlight: "#D9F99D",
  danger: "#BE123C",
  dangerSoft: "#FFE4E6",
  warning: "#B45309",
  warningSoft: "#FEF3C7",
  info: "#0369A1",
  infoSoft: "#E0F2FE",
  scrim: "rgba(4, 16, 11, 0.55)",
  shadow: "rgba(16, 24, 20, 0.10)",
};

const dark: typeof light = {
  bg: "#070F0C",
  surface: "#0D1814",
  raised: "#13211B",
  sunken: "#040A08",
  border: "#21332B",
  ink: "#E8F4EE",
  inkMuted: "#9CB2A8",
  inkFaint: "#6E8279",
  primary: "#34D399",
  primaryPressed: "#6EE7B7",
  onPrimary: "#031E14",
  primarySoft: "#0B2E22",
  accent: "#FBBF24",
  accentSoft: "#3A2706",
  highlight: "#365314",
  danger: "#FB7185",
  dangerSoft: "#3B0A16",
  warning: "#FBBF24",
  warningSoft: "#3A2706",
  info: "#38BDF8",
  infoSoft: "#062537",
  scrim: "rgba(0, 0, 0, 0.6)",
  shadow: "rgba(0, 0, 0, 0.5)",
};

export type Palette = typeof light;

export const fonts = {
  display: "Rubik_600SemiBold",
  displayBold: "Rubik_700Bold",
  displayMedium: "Rubik_500Medium",
  body: "NunitoSans_400Regular",
  bodyMedium: "NunitoSans_600SemiBold",
  bodyBold: "NunitoSans_700Bold",
} as const;

/** 4-pt spacing scale. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, xl: 22, pill: 999 } as const;

export function useTheme() {
  const scheme = useColorScheme();
  const isDark = scheme === "dark";
  return { c: isDark ? dark : light, isDark };
}

/** Category colour keys from the database, mapped to soft tints for tiles. */
export const departmentTint: Record<string, { light: string; dark: string; ink: string }> = {
  sky: { light: "#E0F2FE", dark: "#0B2533", ink: "#0369A1" },
  amber: { light: "#FEF3C7", dark: "#33240A", ink: "#B45309" },
  orange: { light: "#FFEDD5", dark: "#33190A", ink: "#C2410C" },
  rose: { light: "#FFE4E6", dark: "#330E16", ink: "#BE123C" },
  yellow: { light: "#FEF9C3", dark: "#2E2A08", ink: "#A16207" },
  red: { light: "#FEE2E2", dark: "#330C0C", ink: "#B91C1C" },
  cyan: { light: "#CFFAFE", dark: "#082A2E", ink: "#0E7490" },
  violet: { light: "#EDE9FE", dark: "#1E1638", ink: "#6D28D9" },
};
