import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, ChevronRight, MapPin, Search, X } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProductImage, ProductTile } from "@/components/product";
import { StoreMap } from "@/components/store-map";
import { Card, EmptyState, ErrorState, Skeleton, Tappable, Txt } from "@/components/ui";
import { rupees } from "@/lib/format";
import { centred, noFocusRing, useLayout } from "@/lib/layout";
import { useAisle, useAisles, useSearch, useStoreInfo } from "@/lib/queries";
import type { AisleContents, ProductCard } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

/**
 * "Where is it?" — the whole store on one screen. Search drops a pin on the
 * exact shelf; tapping an aisle (on the map or in the directory) lists
 * everything on it, bay by bay, in the order you walk past it.
 */
export default function StoreMapScreen() {
  const params = useLocalSearchParams<{ aisle?: string; q?: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { content, wide, columns } = useLayout();
  const store = useStoreInfo();
  const aisles = useAisles();
  const scroller = useRef<ScrollView>(null);
  const [contentsY, setContentsY] = useState(0);

  const [selected, setSelected] = useState<string | null>(params.aisle?.toUpperCase() ?? null);
  const [found, setFound] = useState<ProductCard | null>(null);
  const [q, setQ] = useState(params.q ?? "");
  const [focused, setFocused] = useState(false);
  const [debounced, setDebounced] = useState((params.q ?? "").trim());
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const search = useSearch(debounced, null);
  const results = (search.data?.results ?? []).filter((r) => r.location).slice(0, 6);
  const showResults = q.trim().length >= 2;

  const aisle = useAisle(selected);
  const plan = store.data?.floorPlan;

  // Column maths: on desktop the map takes ~58% and the directory the rest.
  const pagePad = space.lg;
  const inner = content - pagePad * 2;
  const mapCol = wide ? Math.floor(inner * 0.58) : inner;
  const mapW = mapCol - space.md * 2;
  const mapH = plan ? Math.round(Math.min(560, (mapW * (plan.depth + 2)) / (plan.width + 2))) : 260;

  const pickAisle = (code: string) => {
    setFound(null);
    setSelected(code);
    // Bring the aisle's products into view (the map stays highlighted above).
    setTimeout(() => scroller.current?.scrollTo({ y: Math.max(0, contentsY - space.md), animated: true }), 50);
  };

  const pickProduct = (card: ProductCard) => {
    setFound(card);
    setSelected(card.location?.aisleCode ?? null);
    setQ("");
    setDebounced("");
    scroller.current?.scrollTo({ y: 0, animated: true });
  };

  const directory = (
    <Card padded={false} style={{ overflow: "hidden", flex: wide ? 1 : undefined, maxHeight: wide ? mapH + space.md * 2 + 44 : undefined }}>
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.lg, paddingBottom: space.sm }}>
        <Txt variant="heading">Aisle directory</Txt>
        <Txt variant="caption" tone="muted">{aisles.data ? `${aisles.data.length} aisles · tap one to see its shelves` : "Loading…"}</Txt>
      </View>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.sm, paddingBottom: space.sm }} nestedScrollEnabled>
        {aisles.isLoading && [0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={58} style={{ margin: space.xs }} />)}
        {aisles.data?.map((a) => {
          const active = a.code === selected;
          return (
            <Tappable
              key={a.code}
              onPress={() => pickAisle(a.code)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Aisle ${a.code}, ${a.name}, ${a.productCount} products`}
              style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.sm, borderRadius: radius.md, backgroundColor: active ? c.primarySoft : "transparent" }}
            >
              <View style={{ width: 44, height: 44, borderRadius: radius.md, backgroundColor: active ? c.primary : c.sunken, alignItems: "center", justifyContent: "center" }}>
                <Txt variant="bodyStrong" style={{ color: active ? c.onPrimary : c.ink, fontFamily: fonts.display }}>{a.code}</Txt>
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="bodyStrong" numberOfLines={1}>{a.name}</Txt>
                <Txt variant="caption" tone="muted" numberOfLines={1}>
                  {a.productCount} products{a.categories.length ? ` · ${a.categories.join(", ")}` : ""}
                </Txt>
              </View>
              <ChevronRight size={18} color={c.inkFaint} />
            </Tappable>
          );
        })}
      </ScrollView>
    </Card>
  );

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.xxxl }}>
        <View style={[centred, { paddingHorizontal: pagePad, gap: space.lg }]}>
          {/* Header */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, marginLeft: -space.sm }}>
            <Tappable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} hitSlop={10} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
              <ChevronLeft size={26} color={c.ink} />
            </Tappable>
            <View style={{ flex: 1 }}>
              <Txt variant="title" numberOfLines={1}>Find it in store</Txt>
              <Txt variant="caption" tone="muted" numberOfLines={1}>{store.data?.store.name ?? " "}</Txt>
            </View>
          </View>

          {/* Where is…? */}
          <View style={{ zIndex: 2 }}>
            <View style={{ height: 52, borderRadius: radius.lg, backgroundColor: c.surface, borderWidth: 1.5, borderColor: q || focused ? c.primary : c.border, flexDirection: "row", alignItems: "center", paddingHorizontal: space.md, gap: space.sm }}>
              <Search size={20} color={focused ? c.primary : c.inkFaint} />
              <TextInput
                value={q}
                onChangeText={setQ}
                placeholder="Where is…? Try “atta”, “ghee” or “toothpaste”"
                placeholderTextColor={c.inkFaint}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                onSubmitEditing={() => results[0] && pickProduct(results[0])}
                accessibilityLabel="Find a product in the store"
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={[{ flex: 1, height: "100%", fontFamily: fonts.body, fontSize: 16, color: c.ink }, noFocusRing]}
              />
              {q.length > 0 && (
                <Tappable onPress={() => setQ("")} hitSlop={12} accessibilityLabel="Clear">
                  <X size={20} color={c.inkFaint} />
                </Tappable>
              )}
            </View>
            {showResults && (
              <Animated.View entering={FadeIn.duration(150)} style={{ marginTop: space.sm }}>
                <Card padded={false} style={{ overflow: "hidden" }}>
                  {search.isFetching && results.length === 0 ? (
                    <Txt tone="muted" style={{ padding: space.lg }}>Looking…</Txt>
                  ) : results.length === 0 ? (
                    <Txt tone="muted" style={{ padding: space.lg }}>{debounced.length >= 2 ? `No “${debounced}” on the shelves — ask any staff member.` : "Keep typing…"}</Txt>
                  ) : (
                    results.map((r, i) => (
                      <Tappable key={r.id} onPress={() => pickProduct(r)} accessibilityRole="button" accessibilityLabel={`${r.name}, aisle ${r.location!.aisleCode}`} style={{ flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderTopWidth: i ? 1 : 0, borderTopColor: c.border }}>
                        <ProductImage uri={r.imageUrl} size={40} />
                        <Txt style={{ flex: 1 }} numberOfLines={1}>{r.name}</Txt>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: c.primarySoft, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
                          <MapPin size={13} color={c.primary} />
                          <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }}>Aisle {r.location!.aisleCode}</Txt>
                        </View>
                      </Tappable>
                    ))
                  )}
                </Card>
              </Animated.View>
            )}
          </View>

          {/* What you searched for, and exactly where it is */}
          {found?.location && (
            <Animated.View entering={FadeIn.duration(200)}>
              <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md, borderColor: c.primary, borderWidth: 1.5 }}>
                <ProductImage uri={found.imageUrl} size={56} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt variant="bodyStrong" numberOfLines={1}>{found.name}</Txt>
                  <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }}>{found.location.directions}</Txt>
                  <Txt variant="caption" tone="muted">Shelf {found.location.shelfCode} · {rupees(found.price)}</Txt>
                </View>
                <Tappable onPress={() => router.push(`/product/${found.id}`)} accessibilityRole="button" style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, backgroundColor: c.primary }}>
                  <Txt variant="caption" style={{ color: c.onPrimary, fontFamily: fonts.bodyBold }}>View</Txt>
                </Tappable>
              </Card>
            </Animated.View>
          )}

          {/* Map + directory */}
          <View style={{ flexDirection: wide ? "row" : "column", gap: space.lg, alignItems: wide ? "stretch" : undefined }}>
            <Card padded={false} style={{ width: wide ? mapCol : undefined, padding: space.md, gap: space.sm }}>
              {plan ? (
                <StoreMap width={plan.width} depth={plan.depth} aisles={plan.aisles} target={found?.location ?? null} selectedCode={selected} onAislePress={pickAisle} height={mapH} />
              ) : (
                <Skeleton height={mapH} />
              )}
              <Txt variant="caption" tone="muted" style={{ textAlign: "center" }}>
                {found?.location ? "Follow the dashed line from the entrance to the pin." : "Tap any aisle to see what is on it."}
              </Txt>
            </Card>
            {directory}
          </View>

          {/* The chosen aisle, shelf by shelf */}
          <View onLayout={(e) => setContentsY(e.nativeEvent.layout.y)}>
            {!selected ? (
              <EmptyState icon={<MapPin size={28} color={c.inkMuted} />} title="Pick an aisle" body="Choose one on the map or in the directory to see every product on its shelves." />
            ) : aisle.error ? (
              <ErrorState message={(aisle.error as Error).message} onRetry={() => void aisle.refetch()} />
            ) : aisle.isLoading || !aisle.data ? (
              <View style={{ gap: space.md }}>
                <Skeleton height={28} width={220} />
                <Skeleton height={240} />
              </View>
            ) : (
              <AisleShelves data={aisle.data} columns={columns} width={inner} highlightId={found?.id ?? null} />
            )}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const LEVEL = ["", "bottom", "2nd", "3rd", "4th", "top"];

function AisleShelves({ data, columns, width, highlightId }: { data: AisleContents; columns: number; width: number; highlightId: string | null }) {
  const { c } = useTheme();
  const tileW = Math.floor((width - space.md * (columns - 1)) / columns);
  // One group per bay and side: the stretch of shelving you stand in front of.
  const bays = useMemo(() => {
    const groups = new Map<string, { bay: number; side: "left" | "right"; items: { card: ProductCard; level: number }[] }>();
    for (const s of data.shelves) {
      const key = `${s.bay}-${s.side}`;
      const g = groups.get(key) ?? { bay: s.bay, side: s.side, items: [] };
      for (const p of s.products) g.items.push({ card: p, level: s.level });
      groups.set(key, g);
    }
    return [...groups.values()];
  }, [data]);
  const total = bays.reduce((n, b) => n + b.items.length, 0);

  return (
    <View style={{ gap: space.lg }}>
      <View>
        <Txt variant="title">Aisle {data.aisle.code} · {data.aisle.name}</Txt>
        <Txt variant="caption" tone="muted">{total} products on {bays.length} sections, in the order you walk past them</Txt>
      </View>
      {bays.map((b) => (
        <View key={`${b.bay}-${b.side}`} style={{ gap: space.sm }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
            <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: c.sunken }}>
              <Txt variant="caption" style={{ fontFamily: fonts.bodyBold }}>Bay {b.bay}</Txt>
            </View>
            <Txt variant="caption" tone="muted">on your {b.side} · top to bottom</Txt>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>
            {[...b.items]
              .sort((x, y) => y.level - x.level)
              .map(({ card, level }) => (
                <View key={card.id} style={{ gap: 4 }}>
                  <View style={card.id === highlightId ? { borderRadius: radius.lg + 3, borderWidth: 3, borderColor: c.primary, margin: -3 } : undefined}>
                    <ProductTile card={card} width={tileW} via="search" />
                  </View>
                  <Txt variant="caption" tone="faint" style={{ paddingHorizontal: 4 }}>{LEVEL[level] ?? `${level}th`} shelf</Txt>
                </View>
              ))}
          </View>
        </View>
      ))}
    </View>
  );
}
