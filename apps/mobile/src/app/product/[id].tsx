import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { CalendarClock, ChevronLeft, Info, MapPin, Navigation, ShieldAlert, ShoppingCart, Snowflake } from "lucide-react-native";
import { useState } from "react";
import { FlatList, ScrollView, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Polyline } from "react-native-svg";
import { AddControl, DietMark, NutriScore, Price, ProductTile, StockPill, useCartQuantity } from "@/components/product";
import { StoreMap } from "@/components/store-map";
import { Badge, Card, ErrorState, Skeleton, Tappable, Txt } from "@/components/ui";
import { rupees, shortDate, timeAgo } from "@/lib/format";
import { useProduct, useStoreInfo } from "@/lib/queries";
import type { Nutrition } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { data: p, error, isLoading, refetch } = useProduct(id);
  const store = useStoreInfo();
  const inCart = useCartQuantity(id);
  const [showIngredients, setShowIngredients] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 120 + insets.bottom }}>
        {/* Hero image */}
        <View style={{ backgroundColor: "#FFFFFF", paddingTop: insets.top + 56, paddingBottom: space.xl, alignItems: "center" }}>
          {isLoading ? <Skeleton width={240} height={240} /> : p?.imageUrl ? (
            <Animated.View entering={FadeIn.duration(300)}>
              <Image source={{ uri: p.imageUrl }} style={{ width: 260, height: 260 }} contentFit="contain" transition={250} accessibilityLabel={p.imageAlt} />
            </Animated.View>
          ) : <View style={{ height: 240 }} />}
          {p && p.discountPct > 0 && (
            <View style={{ position: "absolute", left: space.lg, bottom: space.lg, backgroundColor: c.accent, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Txt variant="bodyStrong" style={{ color: "#fff", fontSize: 14 }}>{p.discountPct}% OFF</Txt>
            </View>
          )}
        </View>

        {error && <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />}

        {p && (
          <Animated.View entering={FadeInDown.duration(300)} style={{ padding: space.lg, gap: space.lg }}>
            {/* Title & price */}
            <View style={{ gap: 6 }}>
              {p.categoryPath.length > 0 && <Txt variant="label" tone="faint">{p.categoryPath.map((x) => x.name).join(" › ")}</Txt>}
              <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
                <View style={{ paddingTop: 7 }}><DietMark mark={p.dietaryMark} size={16} /></View>
                <Txt variant="title" style={{ flex: 1 }}>{p.name}</Txt>
              </View>
              {p.brand && <Txt tone="muted">{p.brand}{p.netQuantityLabel ? ` · ${p.netQuantityLabel}` : ""}</Txt>}
            </View>

            <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
              <View style={{ gap: 6 }}>
                <Price price={p.price} mrp={p.mrp} large />
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <LiveDot />
                  <Txt variant="caption" tone="faint">Live price{p.priceSince ? ` · updated ${timeAgo(p.priceSince)}` : ""} · incl. GST</Txt>
                </View>
              </View>
              {p.priceHistory.length > 1 && <PriceSparkline points={p.priceHistory.map((h) => h.price)} />}
            </View>
            <StockPill stock={p.stock} />

            {/* Where is it */}
            {p.location ? (
              <Card padded={false} style={{ overflow: "hidden" }}>
                <View style={{ padding: space.lg, gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Navigation size={18} color={c.primary} />
                    <Txt variant="heading">Where to find it</Txt>
                  </View>
                  <Txt style={{ fontFamily: fonts.bodyMedium }}>{p.location.directions}</Txt>
                  <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", marginTop: 2 }}>
                    <Badge tone="primary" label={`Aisle ${p.location.aisleCode}`} icon={<MapPin size={12} color={c.primary} />} />
                    <Badge label={`Bay ${p.location.bay}`} />
                    <Badge label={`Shelf ${p.location.shelfCode}`} />
                  </View>
                </View>
                {store.data && <StoreMap width={store.data.floorPlan.width} depth={store.data.floorPlan.depth} aisles={store.data.floorPlan.aisles} target={p.location} height={210} />}
                <Tappable onPress={() => router.push(`/map?aisle=${p.location!.aisleCode}`)} accessibilityRole="button" style={{ padding: space.md, alignItems: "center", borderTopWidth: 1, borderTopColor: c.border }}>
                  <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }}>See everything in aisle {p.location.aisleCode} →</Txt>
                </Tappable>
              </Card>
            ) : (
              <Card><Txt tone="muted">Shelf location not set yet — ask any staff member.</Txt></Card>
            )}

            {/* Freshness */}
            {(p.nearestExpiry || p.storageInstruction) && (
              <View style={{ flexDirection: "row", gap: space.md }}>
                {p.nearestExpiry && (
                  <Card style={{ flex: 1, gap: 4 }}>
                    <CalendarClock size={18} color={c.info} />
                    <Txt variant="caption" tone="faint">Freshest batch on shelf</Txt>
                    <Txt variant="bodyStrong">Best before {shortDate(p.nearestExpiry)}</Txt>
                  </Card>
                )}
                {p.storageInstruction && (
                  <Card style={{ flex: 1, gap: 4 }}>
                    <Snowflake size={18} color={c.info} />
                    <Txt variant="caption" tone="faint">Storage</Txt>
                    <Txt variant="bodyStrong" style={{ fontSize: 14 }}>{p.storageInstruction}</Txt>
                  </Card>
                )}
              </View>
            )}

            {/* Nutrition */}
            {p.nutrition && <NutritionCard n={p.nutrition} />}

            {/* Ingredients & allergens */}
            {p.allergens.length > 0 && (
              <Card style={{ gap: space.sm, backgroundColor: c.warningSoft, borderColor: c.warning }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <ShieldAlert size={18} color={c.warning} />
                  <Txt variant="heading">Contains</Txt>
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {p.allergens.map((a) => <Badge key={a} tone="warning" label={a} />)}
                </View>
              </Card>
            )}
            {p.ingredients && (
              <Tappable onPress={() => setShowIngredients((s) => !s)} accessibilityRole="button" accessibilityState={{ expanded: showIngredients }}>
                <Card style={{ gap: space.sm }}>
                  <Txt variant="heading">Ingredients</Txt>
                  <Txt variant="caption" tone="muted" numberOfLines={showIngredients ? undefined : 3}>{p.ingredients}</Txt>
                  <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }}>{showIngredients ? "Show less" : "Show all"}</Txt>
                </Card>
              </Tappable>
            )}

            {p.attribution && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Info size={14} color={c.inkFaint} />
                <Txt variant="caption" tone="faint">Product details from {p.attribution.source} (ODbL)</Txt>
              </View>
            )}
          </Animated.View>
        )}

        {p && p.similar.length > 0 && (
          <View style={{ gap: space.md }}>
            <Txt variant="title" style={{ paddingHorizontal: space.lg }}>You might also like</Txt>
            <FlatList horizontal data={p.similar} keyExtractor={(x) => x.id} showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }} renderItem={({ item }) => <ProductTile card={item} via="recommendation" />} />
          </View>
        )}
      </ScrollView>

      {/* Back */}
      <Tappable onPress={() => router.back()} accessibilityLabel="Back" hitSlop={10} style={{ position: "absolute", top: insets.top + 8, left: space.lg, width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 8, elevation: 3 }}>
        <ChevronLeft size={24} color="#0B1F17" />
      </Tappable>

      {/* Add bar */}
      {p && (
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: insets.bottom + space.md, backgroundColor: c.surface, borderTopWidth: 1, borderTopColor: c.border, flexDirection: "row", alignItems: "center", gap: space.md }}>
          <View style={{ flex: 1 }}>
            <Txt variant="price" style={{ fontSize: 20 }}>{rupees(p.price)}</Txt>
            {inCart > 0 ? (
              <Tappable onPress={() => router.push("/cart")} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <ShoppingCart size={13} color={c.primary} />
                <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }}>{inCart} in cart · view</Txt>
              </Tappable>
            ) : (
              <Txt variant="caption" tone="faint">per {p.netQuantityLabel ?? "unit"}</Txt>
            )}
          </View>
          <AddControl card={p} via="search" />
        </View>
      )}
    </View>
  );
}

function LiveDot() {
  const { c } = useTheme();
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary }} />;
}

function PriceSparkline({ points }: { points: number[] }) {
  const { c } = useTheme();
  const w = 96;
  const h = 34;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const xy = points.map((v, i) => [(i / (points.length - 1)) * (w - 6) + 3, h - 4 - ((v - min) / span) * (h - 8)] as const);
  const last = xy[xy.length - 1]!;
  return (
    <View accessibilityLabel={`Price history: ${points.map((p) => rupees(p)).join(", ")}`} style={{ alignItems: "flex-end", gap: 2 }}>
      <Svg width={w} height={h}>
        <Polyline points={xy.map(([x, y]) => `${x},${y}`).join(" ")} fill="none" stroke={c.primary} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <Circle cx={last[0]} cy={last[1]} r={3.5} fill={c.primary} />
      </Svg>
      <Txt variant="caption" tone="faint" style={{ fontSize: 11 }}>Price trend</Txt>
    </View>
  );
}

function NutritionCard({ n }: { n: Nutrition }) {
  const { c } = useTheme();
  const rows: [string, number | undefined, string, boolean?][] = [
    ["Protein", n.proteinG, "g", true],
    ["Carbohydrates", n.carbohydrateG, "g"],
    ["  of which sugars", n.ofWhichSugarsG, "g"],
    ["Fat", n.fatG, "g"],
    ["  of which saturated", n.ofWhichSaturatesG, "g"],
    ["Fibre", n.fibreG, "g"],
    ["Sodium", n.sodiumMg, "mg"],
  ];
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View>
          <Txt variant="heading">Nutrition</Txt>
          <Txt variant="caption" tone="faint">per 100 g / ml</Txt>
        </View>
        <NutriScore grade={n.nutriScore} />
      </View>
      <View style={{ flexDirection: "row", gap: space.md }}>
        <Big value={n.energyKcal} unit="kcal" label="Energy" tint={c.accentSoft} ink={c.accent} />
        <Big value={n.proteinG} unit="g" label="Protein" tint={c.primarySoft} ink={c.primary} />
      </View>
      <View style={{ gap: 2 }}>
        {rows.filter(([, v]) => v !== undefined).map(([label, v, unit, strong]) => (
          <View key={label} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: c.border }}>
            <Txt variant="caption" tone={label.startsWith("  ") ? "faint" : "muted"} style={strong ? { fontFamily: fonts.bodyBold, color: c.ink } : undefined}>{label.trim()}</Txt>
            <Txt variant="caption" style={{ fontFamily: fonts.bodyBold, fontVariant: ["tabular-nums"] }}>{v} {unit}</Txt>
          </View>
        ))}
      </View>
      {n.novaGroup && (
        <Txt variant="caption" tone="faint">
          NOVA group {n.novaGroup} — {["", "unprocessed or minimally processed", "processed culinary ingredient", "processed food", "ultra-processed food"][n.novaGroup]}
        </Txt>
      )}
    </Card>
  );
}

function Big({ value, unit, label, tint, ink }: { value?: number; unit: string; label: string; tint: string; ink: string }) {
  if (value === undefined) return null;
  return (
    <View style={{ flex: 1, backgroundColor: tint, borderRadius: radius.md, padding: space.md }}>
      <Txt variant="caption" style={{ color: ink, fontFamily: fonts.bodyBold }}>{label}</Txt>
      <Txt variant="priceLarge" style={{ color: ink, fontSize: 26 }}>
        {value}
        <Txt variant="caption" style={{ color: ink }}> {unit}</Txt>
      </Txt>
    </View>
  );
}
