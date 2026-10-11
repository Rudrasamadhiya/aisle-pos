import { BlurView } from "expo-blur";
import { House, ScanBarcode, Search, ShoppingCart, UserRound } from "lucide-react-native";
import type { ComponentProps } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { Tabs } from "expo-router";
import { tap } from "@/lib/haptics";
import { useCart } from "@/lib/queries";
import { fonts, radius, useTheme } from "@/theme";

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

const ICONS = { index: House, search: Search, scan: ScanBarcode, cart: ShoppingCart, account: UserRound } as const;
const LABELS = { index: "Home", search: "Search", scan: "Scan", cart: "Cart", account: "Account" } as const;

/**
 * Bottom navigation: five top-level destinations, icon + label on each, the
 * Scan action raised in the centre because it is the in-store primary
 * action, and a live badge on Cart.
 */
export function TabBar({ state, navigation }: TabBarProps) {
  const { c, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { data } = useCart();
  const units = data?.cart.unitCount ?? 0;

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      {Platform.OS === "ios" ? (
        <BlurView intensity={60} tint={isDark ? "dark" : "light"} style={StyleSheet.absoluteFill} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: c.surface }]} />
      )}
      <View style={[StyleSheet.absoluteFill, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, backgroundColor: Platform.OS === "ios" ? (isDark ? "rgba(13,24,20,0.7)" : "rgba(255,255,255,0.75)") : "transparent" }]} />
      <View style={[styles.row, { width: "100%", maxWidth: 640, alignSelf: "center" }]}>
        {state.routes.map((route, index) => {
          const name = route.name as keyof typeof ICONS;
          if (!(name in ICONS)) return null;
          const focused = state.index === index;
          const Icon = ICONS[name];
          const onPress = () => {
            tap();
            const e = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
            if (!focused && !e.defaultPrevented) navigation.navigate(route.name);
          };
          if (name === "scan") {
            return (
              <Pressable key={route.key} onPress={onPress} accessibilityRole="button" accessibilityLabel="Scan a barcode" style={styles.scanSlot}>
                <View style={[styles.scanBtn, { backgroundColor: c.primary, shadowColor: c.primary }]}>
                  <ScanBarcode size={26} color={c.onPrimary} strokeWidth={2.2} />
                </View>
                <Text style={[styles.label, { color: focused ? c.primary : c.inkMuted, marginTop: 4 }]}>Scan</Text>
              </Pressable>
            );
          }
          const color = focused ? c.primary : c.inkFaint;
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={name === "cart" && units > 0 ? `Cart, ${units} items` : LABELS[name]}
              style={styles.item}
            >
              <View>
                <Icon size={24} color={color} strokeWidth={focused ? 2.4 : 2} />
                {name === "cart" && units > 0 && (
                  <Animated.View key={units} entering={ZoomIn.springify()} style={[styles.badge, { backgroundColor: c.accent, borderColor: c.surface }]}>
                    <Text style={styles.badgeText}>{units > 99 ? "99+" : units}</Text>
                  </Animated.View>
                )}
              </View>
              <Text style={[styles.label, { color, fontFamily: focused ? fonts.bodyBold : fonts.bodyMedium }]}>{LABELS[name]}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: 8 },
  row: { flexDirection: "row", alignItems: "flex-end" },
  item: { flex: 1, alignItems: "center", justifyContent: "flex-end", gap: 3, minHeight: 48 },
  label: { fontSize: 11, fontFamily: fonts.bodyMedium },
  scanSlot: { flex: 1, alignItems: "center", marginTop: -26 },
  scanBtn: { width: 60, height: 60, borderRadius: 22, alignItems: "center", justifyContent: "center", shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 8 },
  badge: { position: "absolute", top: -6, right: -12, minWidth: 20, height: 20, borderRadius: radius.pill, paddingHorizontal: 5, alignItems: "center", justifyContent: "center", borderWidth: 2 },
  badgeText: { color: "#fff", fontSize: 11, fontFamily: fonts.bodyBold },
});

/** Space to leave under scrolling content so the floating bar never hides it. */
export const TAB_BAR_SPACE = 110;
