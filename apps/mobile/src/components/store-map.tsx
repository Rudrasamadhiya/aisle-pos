import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Defs, G, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from "react-native-svg";
import type { FloorAisle, ShelfLocation } from "@/lib/types";
import { radius, useTheme } from "@/theme";

const AISLE_W = 1.3; // metres

/**
 * Top-down floor plan drawn from the store's real aisle coordinates (stored
 * in the `aisles` collection). The target aisle is highlighted, a pin pulses
 * at the exact bay, and a dashed path leads from the entrance — so the
 * shopper walks straight there instead of searching the whole store.
 */
export function StoreMap({
  width,
  depth,
  aisles,
  target,
  highlightCodes = [],
  height = 220,
  selectedCode = null,
  onAislePress,
}: {
  width: number;
  depth: number;
  aisles: FloorAisle[];
  target?: ShelfLocation | null;
  /** Extra aisles to tint (e.g. every aisle on the shopping list). */
  highlightCodes?: string[];
  height?: number;
  /** An aisle picked on the store directory (highlighted like a target, no pin). */
  selectedCode?: string | null;
  /** Makes every aisle tappable. */
  onAislePress?: (code: string) => void;
}) {
  const { c, isDark } = useTheme();
  const pad = 1;
  const vbW = width + pad * 2;
  const vbH = depth + pad * 2;
  const scale = height / vbH;
  const viewW = vbW * scale;

  const targetAisle = target ? aisles.find((a) => a.code === target.aisleCode) : undefined;
  // Bays 1–5 run along the left face, 6–10 along the right.
  const pin = targetAisle && target
    ? {
        x: targetAisle.position.x + (target.side === "left" ? -0.15 : AISLE_W + 0.15),
        y: targetAisle.position.y + ((((target.bay - 1) % 5) + 0.5) / 5) * targetAisle.lengthM,
      }
    : null;
  const entrance = { x: width / 2, y: depth - 0.6 };

  return (
    <View style={{ height, width: "100%", alignItems: "center", overflow: "hidden", borderRadius: radius.lg, backgroundColor: isDark ? "#0A1512" : "#F3F8F5" }} accessibilityRole="image" accessibilityLabel={target ? `Store map. ${target.directions}` : "Store map"}>
      <View style={{ width: viewW, height }}>
        <Svg width={viewW} height={height} viewBox={`${-pad} ${-pad} ${vbW} ${vbH}`}>
          <Defs>
            <LinearGradient id="floor" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={isDark ? "#0E1C17" : "#FFFFFF"} />
              <Stop offset="1" stopColor={isDark ? "#0A1512" : "#EEF5F1"} />
            </LinearGradient>
          </Defs>
          {/* Walls */}
          <Rect x={0} y={0} width={width} height={depth} rx={0.8} fill="url(#floor)" stroke={c.border} strokeWidth={0.12} />
          {/* Billing counters near the exit */}
          {[0, 1, 2].map((i) => (
            <Rect key={i} x={width - 9 + i * 2.6} y={depth - 3.2} width={1.8} height={1.2} rx={0.25} fill={c.sunken} stroke={c.border} strokeWidth={0.08} />
          ))}
          <SvgText x={width - 6.4} y={depth - 3.6} fontSize={0.7} fill={c.inkFaint} textAnchor="middle">Billing</SvgText>

          {/* Walking path from the entrance */}
          {pin && (
            <Path
              d={`M ${entrance.x} ${entrance.y} L ${entrance.x} ${targetAisle!.position.y + targetAisle!.lengthM + 1.4} L ${pin.x} ${targetAisle!.position.y + targetAisle!.lengthM + 1.4} L ${pin.x} ${pin.y}`}
              stroke={c.primary}
              strokeWidth={0.22}
              strokeDasharray="0.5 0.4"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {aisles.map((a) => {
            const isTarget = a.code === target?.aisleCode || a.code === selectedCode;
            const isListed = highlightCodes.includes(a.code);
            return (
              <G key={a.id}>
                <Rect
                  x={a.position.x}
                  y={a.position.y}
                  width={AISLE_W}
                  height={a.lengthM}
                  rx={0.25}
                  fill={isTarget ? c.primary : isListed ? c.primarySoft : isDark ? "#1A2B24" : "#DCE8E1"}
                  stroke={isTarget ? c.primary : c.border}
                  strokeWidth={0.08}
                />
                {/* shelf divisions */}
                {Array.from({ length: 4 }, (_, i) => (
                  <Line key={i} x1={a.position.x} x2={a.position.x + AISLE_W} y1={a.position.y + ((i + 1) * a.lengthM) / 5} y2={a.position.y + ((i + 1) * a.lengthM) / 5} stroke={isTarget ? c.onPrimary : c.border} strokeOpacity={0.5} strokeWidth={0.06} />
                ))}
                <SvgText x={a.position.x + AISLE_W / 2} y={a.position.y - 0.45} fontSize={0.78} fontWeight="700" fill={isTarget ? c.primary : c.inkFaint} textAnchor="middle">
                  {a.code}
                </SvgText>
              </G>
            );
          })}

          {/* Entrance */}
          <Rect x={entrance.x - 1.6} y={depth - 0.25} width={3.2} height={0.5} rx={0.2} fill={c.accent} />
          <SvgText x={entrance.x} y={depth - 0.9} fontSize={0.7} fill={c.inkMuted} textAnchor="middle">Entrance</SvgText>
        </Svg>
        {onAislePress &&
          aisles.map((a) => (
            // Generous touch target: the aisle plus its label and a little floor either side.
            <Pressable
              key={a.id}
              onPress={() => onAislePress(a.code)}
              accessibilityRole="button"
              accessibilityLabel={`Aisle ${a.code}, ${a.name}`}
              accessibilityState={{ selected: a.code === selectedCode }}
              style={{ position: "absolute", left: (a.position.x + pad - 0.5) * scale, top: (a.position.y + pad - 1.4) * scale, width: (AISLE_W + 1) * scale, height: (a.lengthM + 1.6) * scale }}
            />
          ))}
        {pin && <Pin left={(pin.x + pad) * scale} top={(pin.y + pad) * scale} color={c.primary} />}
      </View>
    </View>
  );
}

function Pin({ left, top, color }: { left: number; top: number; color: string }) {
  const s = useSharedValue(0);
  useEffect(() => {
    s.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1, false);
  }, [s]);
  const ring = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + s.value * 1.8 }], opacity: 0.55 * (1 - s.value) }));
  return (
    <View pointerEvents="none" style={{ position: "absolute", left: left - 14, top: top - 14, width: 28, height: 28, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={[{ position: "absolute", width: 28, height: 28, borderRadius: 14, backgroundColor: color }, ring]} />
      <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: color, borderWidth: 3, borderColor: "#fff" }} />
    </View>
  );
}
