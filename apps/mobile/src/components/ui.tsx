import { useEffect, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, Easing } from "react-native-reanimated";
import { fonts, radius, space, useTheme } from "@/theme";

type Variant = "display" | "title" | "heading" | "body" | "bodyStrong" | "caption" | "label" | "price" | "priceLarge";

const sizes: Record<Variant, TextStyle> = {
  display: { fontFamily: fonts.displayBold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  title: { fontFamily: fonts.display, fontSize: 22, lineHeight: 28, letterSpacing: -0.3 },
  heading: { fontFamily: fonts.display, fontSize: 17, lineHeight: 22 },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: fonts.bodyBold, fontSize: 16, lineHeight: 23 },
  caption: { fontFamily: fonts.body, fontSize: 13, lineHeight: 18 },
  label: { fontFamily: fonts.bodyBold, fontSize: 12, lineHeight: 16, letterSpacing: 0.4, textTransform: "uppercase" },
  price: { fontFamily: fonts.display, fontSize: 16, fontVariant: ["tabular-nums"] },
  priceLarge: { fontFamily: fonts.displayBold, fontSize: 28, fontVariant: ["tabular-nums"], letterSpacing: -0.5 },
};

export function Txt({ variant = "body", tone = "ink", style, ...rest }: TextProps & { variant?: Variant; tone?: "ink" | "muted" | "faint" | "primary" | "accent" | "danger" | "onPrimary" | "info" }) {
  const { c } = useTheme();
  const color = { ink: c.ink, muted: c.inkMuted, faint: c.inkFaint, primary: c.primary, accent: c.accent, danger: c.danger, onPrimary: c.onPrimary, info: c.info }[tone];
  return <Text maxFontSizeMultiplier={1.6} style={[sizes[variant], { color }, style]} {...rest} />;
}

/** Pressable with a quick scale-down: visible feedback within 100 ms of touch. */
export function Tappable({ style, children, ...rest }: PressableProps & { style?: StyleProp<ViewStyle>; children: ReactNode }) {
  return (
    <Pressable {...rest} style={({ pressed }) => [style, pressed && { transform: [{ scale: 0.97 }], opacity: 0.92 }]}>
      {children}
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  variant = "primary",
  size = "md",
  icon,
  loading,
  disabled,
  style,
  accessibilityLabel,
}: {
  title: string;
  onPress?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "lg";
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  const bg = { primary: c.primary, secondary: c.raised, ghost: "transparent", danger: c.dangerSoft }[variant];
  const fg = { primary: c.onPrimary, secondary: c.ink, ghost: c.primary, danger: c.danger }[variant];
  return (
    <Tappable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      style={[
        styles.btn,
        { backgroundColor: bg, minHeight: size === "lg" ? 56 : 48, borderColor: variant === "secondary" ? c.border : "transparent" },
        (disabled || loading) && { opacity: 0.5 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon}
      <Text style={{ fontFamily: fonts.bodyBold, fontSize: size === "lg" ? 17 : 15, color: fg }}>{title}</Text>
    </Tappable>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) {
  const { c } = useTheme();
  return <View style={[{ backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border }, padded && { padding: space.lg }, style]}>{children}</View>;
}

export function Badge({ label, tone = "neutral", icon }: { label: string; tone?: "neutral" | "primary" | "accent" | "danger" | "info" | "warning"; icon?: ReactNode }) {
  const { c } = useTheme();
  const map = {
    neutral: [c.raised, c.inkMuted],
    primary: [c.primarySoft, c.primary],
    accent: [c.accentSoft, c.accent],
    danger: [c.dangerSoft, c.danger],
    info: [c.infoSoft, c.info],
    warning: [c.warningSoft, c.warning],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 }}>
      {icon}
      <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: fg }}>{label}</Text>
    </View>
  );
}

export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress?: () => void; icon?: ReactNode }) {
  const { c } = useTheme();
  return (
    <Tappable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(active) }}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primarySoft : c.surface }}
    >
      {icon}
      <Text style={{ fontFamily: fonts.bodyMedium, fontSize: 14, color: active ? c.primary : c.inkMuted }}>{label}</Text>
    </Tappable>
  );
}

/** Shimmering placeholder that reserves the space content will occupy (no layout jump). */
export function Skeleton({ width, height, style }: { width?: number | `${number}%`; height: number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  const o = useSharedValue(0.5);
  useEffect(() => {
    o.value = withRepeat(withTiming(1, { duration: 750, easing: Easing.inOut(Easing.ease) }), -1, true);
  }, [o]);
  const a = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[{ width: width ?? "100%", height, borderRadius: radius.md, backgroundColor: c.sunken }, a, style]} />;
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: "center", paddingVertical: 48, paddingHorizontal: 32, gap: 8 }}>
      {icon && <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: c.raised, alignItems: "center", justifyContent: "center", marginBottom: 8 }}>{icon}</View>}
      <Txt variant="heading" style={{ textAlign: "center" }}>{title}</Txt>
      {body && <Txt variant="caption" tone="muted" style={{ textAlign: "center", maxWidth: 300 }}>{body}</Txt>}
      {action && <View style={{ marginTop: 12 }}>{action}</View>}
    </View>
  );
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", paddingHorizontal: space.lg, marginBottom: space.md }}>
      <Txt variant="title">{title}</Txt>
      {action && (
        <Tappable onPress={onAction} hitSlop={12} accessibilityRole="button">
          <Txt variant="bodyStrong" tone="primary">{action}</Txt>
        </Tappable>
      )}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <EmptyState title="Something went wrong" body={message} action={onRetry ? <Button title="Try again" variant="secondary" onPress={onRetry} /> : undefined} />;
}

const styles = StyleSheet.create({
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: radius.md, paddingHorizontal: 20, borderWidth: 1 },
});
