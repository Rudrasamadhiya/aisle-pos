import { Image } from "expo-image";
import { router } from "expo-router";
import { MapPin, Minus, Plus } from "lucide-react-native";
import { Platform, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { ZoomIn } from "react-native-reanimated";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { rupees } from "@/lib/format";
import { added, tap, warn } from "@/lib/haptics";
import { useCart, useSetQuantity } from "@/lib/queries";
import type { DietaryMark, ProductCard } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";
import { Tappable, Txt } from "./ui";

/** Rows and tiles contain an Add button; on web a <button> inside a <button> is invalid HTML. */
const CONTAINER_ROLE = Platform.OS === "web" ? undefined : ("button" as const);

/** The FSSAI veg / non-veg symbol: a dot (veg) or triangle (non-veg) in a square. */
export function DietMark({ mark, size = 16 }: { mark: DietaryMark | null | undefined; size?: number }) {
  if (!mark) return null;
  const veg = mark === "veg" || mark === "vegan";
  const color = veg ? "#16A34A" : mark === "egg" ? "#CA8A04" : "#92400E";
  const label = mark === "vegan" ? "Vegan" : veg ? "Vegetarian" : mark === "egg" ? "Contains egg" : "Non-vegetarian";
  return (
    <View accessibilityLabel={label} accessibilityRole="image">
      <Svg width={size} height={size} viewBox="0 0 16 16">
        <Rect x={0.75} y={0.75} width={14.5} height={14.5} rx={2.5} fill="#fff" stroke={color} strokeWidth={1.5} />
        {veg ? <Circle cx={8} cy={8} r={3.6} fill={color} /> : <Path d="M8 4 L12 11.5 H4 Z" fill={color} />}
      </Svg>
    </View>
  );
}

const NUTRI: Record<string, string> = { a: "#038141", b: "#85BB2F", c: "#FECB02", d: "#EE8100", e: "#E63E11" };
export function NutriScore({ grade }: { grade?: string | null }) {
  if (!grade) return null;
  return (
    <View accessibilityLabel={`Nutri-Score ${grade.toUpperCase()}`} style={{ flexDirection: "row", alignItems: "center", backgroundColor: "#fff", borderRadius: 8, padding: 3, gap: 2 }}>
      {["a", "b", "c", "d", "e"].map((g) => (
        <View key={g} style={{ width: g === grade ? 26 : 18, height: g === grade ? 26 : 18, borderRadius: g === grade ? 7 : 4, backgroundColor: NUTRI[g], alignItems: "center", justifyContent: "center", borderWidth: g === grade ? 2 : 0, borderColor: "#fff" }}>
          <Text style={{ color: "#fff", fontFamily: fonts.displayBold, fontSize: g === grade ? 14 : 10 }}>{g.toUpperCase()}</Text>
        </View>
      ))}
    </View>
  );
}

export function StockPill({ stock }: { stock: ProductCard["stock"] }) {
  const { c } = useTheme();
  const conf = {
    in_stock: { bg: c.primarySoft, fg: c.primary, label: "In stock" },
    low: { bg: c.warningSoft, fg: c.warning, label: `Only ${stock.available} left` },
    out_of_stock: { bg: c.dangerSoft, fg: c.danger, label: "Out of stock" },
  }[stock.state];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", backgroundColor: conf.bg, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: conf.fg }} />
      <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: conf.fg }}>{conf.label}</Text>
    </View>
  );
}

export function Price({ price, mrp, large }: { price: number; mrp: number; large?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
      <Txt variant={large ? "priceLarge" : "price"}>{rupees(price)}</Txt>
      {mrp > price && <Txt variant="caption" tone="faint" style={{ textDecorationLine: "line-through" }}>{rupees(mrp)}</Txt>}
    </View>
  );
}

export function useCartQuantity(productId: string): number {
  const { data } = useCart();
  return data?.cart.lines.find((l) => l.productId === productId)?.quantity ?? 0;
}

/** "Add" turns into a − n + stepper once the item is in the cart. */
export function AddControl({ card, via = "search", compact }: { card: ProductCard; via?: string; compact?: boolean }) {
  const { c } = useTheme();
  const qty = useCartQuantity(card.id);
  const setQty = useSetQuantity();
  const out = card.stock.state === "out_of_stock";
  const h = compact ? 36 : 44;

  const change = (n: number) => {
    if (n > qty && card.stock.available > 0 && n > card.stock.available) {
      warn();
      return;
    }
    if (n > qty) added();
    else tap();
    setQty.mutate({ productId: card.id, quantity: n, via, card });
  };

  if (out) {
    return (
      <View style={{ height: h, borderRadius: radius.md, backgroundColor: c.raised, alignItems: "center", justifyContent: "center", paddingHorizontal: 12 }}>
        <Txt variant="caption" tone="faint">Sold out</Txt>
      </View>
    );
  }
  if (qty === 0) {
    return (
      <Tappable onPress={() => change(1)} accessibilityRole="button" accessibilityLabel={`Add ${card.name} to cart`} style={{ height: h, minWidth: compact ? 64 : 88, borderRadius: radius.md, borderWidth: 1.5, borderColor: c.primary, backgroundColor: c.primarySoft, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 12 }}>
        <Plus size={16} color={c.primary} strokeWidth={2.5} />
        <Text style={{ fontFamily: fonts.bodyBold, color: c.primary, fontSize: 14 }}>Add</Text>
      </Tappable>
    );
  }
  return (
    <Animated.View entering={ZoomIn.duration(180)} style={{ height: h, flexDirection: "row", alignItems: "center", borderRadius: radius.md, backgroundColor: c.primary }}>
      <Tappable onPress={() => change(qty - 1)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Remove one ${card.name}`} style={{ width: h, height: h, alignItems: "center", justifyContent: "center" }}>
        <Minus size={16} color={c.onPrimary} strokeWidth={2.5} />
      </Tappable>
      <Text accessibilityLabel={`${qty} in cart`} style={{ minWidth: 22, textAlign: "center", fontFamily: fonts.displayBold, color: c.onPrimary, fontSize: 15, fontVariant: ["tabular-nums"] }}>{qty}</Text>
      <Tappable onPress={() => change(qty + 1)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Add one more ${card.name}`} style={{ width: h, height: h, alignItems: "center", justifyContent: "center" }}>
        <Plus size={16} color={c.onPrimary} strokeWidth={2.5} />
      </Tappable>
    </Animated.View>
  );
}

export function ProductImage({ uri, size, style }: { uri: string | null | undefined; size: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ width: size, height: size, borderRadius: radius.md, backgroundColor: "#fff", overflow: "hidden" }, style]}>
      {uri ? <Image source={{ uri }} style={{ width: "100%", height: "100%" }} contentFit="contain" transition={180} cachePolicy="memory-disk" recyclingKey={uri} /> : null}
    </View>
  );
}

/** Grid tile for carousels and category pages. */
export function ProductTile({ card, width = 160, via }: { card: ProductCard; width?: number; via?: string }) {
  const { c } = useTheme();
  return (
    <Tappable onPress={() => router.push(`/product/${card.id}`)} accessibilityRole={CONTAINER_ROLE} accessibilityLabel={`${card.name}, ${rupees(card.price)}`} style={{ width, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, padding: space.md, gap: 8 }}>
      <View>
        <ProductImage uri={card.imageUrl} size={width - space.md * 2} style={{ backgroundColor: "#fff" }} />
        {card.discountPct > 0 && (
          <View style={{ position: "absolute", top: 6, left: 6, backgroundColor: c.accent, borderRadius: 8, paddingHorizontal: 6, paddingVertical: 2 }}>
            <Text style={{ fontFamily: fonts.bodyBold, fontSize: 11, color: "#fff" }}>{card.discountPct}% OFF</Text>
          </View>
        )}
        <View style={{ position: "absolute", top: 6, right: 6 }}><DietMark mark={card.dietaryMark} size={14} /></View>
      </View>
      <Txt variant="caption" numberOfLines={2} style={{ minHeight: 36, fontFamily: fonts.bodyMedium, color: c.ink }}>{card.name}</Txt>
      {card.location && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          <MapPin size={12} color={c.inkFaint} />
          <Txt variant="caption" tone="faint" style={{ fontSize: 12 }}>Aisle {card.location.aisleCode}</Txt>
        </View>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <Price price={card.price} mrp={card.mrp} />
      </View>
      <AddControl card={card} via={via} compact />
    </Tappable>
  );
}

/** Full-width row for search results and lists. */
export function ProductRow({ card, via = "search" }: { card: ProductCard; via?: string }) {
  const { c } = useTheme();
  return (
    <Tappable onPress={() => router.push(`/product/${card.id}`)} accessibilityRole={CONTAINER_ROLE} accessibilityLabel={`${card.name}, ${rupees(card.price)}`} style={{ flexDirection: "row", gap: space.md, padding: space.md, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border }}>
      <ProductImage uri={card.imageUrl} size={76} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: "row", gap: 6, alignItems: "flex-start" }}>
          <View style={{ paddingTop: 3 }}><DietMark mark={card.dietaryMark} size={13} /></View>
          <Txt variant="bodyStrong" numberOfLines={2} style={{ flex: 1, fontSize: 15, lineHeight: 20 }}>{card.name}</Txt>
        </View>
        {card.location ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <MapPin size={13} color={c.primary} />
            <Txt variant="caption" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
              Aisle {card.location.aisleCode} · {card.location.aisleName}
            </Txt>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
          <View style={{ gap: 4 }}>
            <Price price={card.price} mrp={card.mrp} />
            <StockPill stock={card.stock} />
          </View>
          <AddControl card={card} via={via} compact />
        </View>
      </View>
    </Tappable>
  );
}
