import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { useMemo, useState } from "react";
import { FlatList, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DietMark, ProductTile } from "@/components/product";
import { Chip, EmptyState, ErrorState, Skeleton, Tappable, Txt } from "@/components/ui";
import { useCategory, useStoreInfo } from "@/lib/queries";
import { space, useTheme } from "@/theme";

export default function CategoryScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const store = useStoreInfo();
  const department = store.data?.departments.find((d) => d.slug === slug || d.children.some((ch) => ch.slug === slug));
  const [sub, setSub] = useState<string | null>(null);
  const [vegOnly, setVegOnly] = useState(false);
  const { data, isLoading, error, refetch } = useCategory(sub ?? slug);

  const tileW = (width - space.lg * 2 - space.md) / 2;
  const products = useMemo(() => (data?.products ?? []).filter((p) => !vegOnly || p.dietaryMark === "veg" || p.dietaryMark === "vegan"), [data, vegOnly]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, paddingHorizontal: space.md }}>
        <Tappable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <ChevronLeft size={26} color={c.ink} />
        </Tappable>
        <Txt variant="title" style={{ flex: 1 }} numberOfLines={1}>{department?.name ?? data?.category.name ?? ""}</Txt>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm }}>
        <Chip label="Veg" active={vegOnly} onPress={() => setVegOnly((v) => !v)} icon={<DietMark mark="veg" size={13} />} />
        {department && <Chip label="All" active={!sub} onPress={() => setSub(null)} />}
        {department?.children.map((ch) => <Chip key={ch.id} label={`${ch.name} · ${ch.productCount}`} active={sub === ch.slug} onPress={() => setSub(ch.slug)} />)}
      </ScrollView>

      {error ? (
        <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />
      ) : (
        <FlatList
          data={products}
          keyExtractor={(p) => p.id}
          numColumns={2}
          columnWrapperStyle={{ gap: space.md }}
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: insets.bottom + space.xxl, gap: space.md }}
          renderItem={({ item }) => <ProductTile card={item} width={tileW} via="search" />}
          ListEmptyComponent={
            isLoading ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.md }}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} width={tileW} height={290} />)}</View>
            ) : (
              <EmptyState title="Nothing here yet" body={vegOnly ? "No vegetarian items in this aisle — try turning the filter off." : undefined} />
            )
          }
        />
      )}
    </View>
  );
}
