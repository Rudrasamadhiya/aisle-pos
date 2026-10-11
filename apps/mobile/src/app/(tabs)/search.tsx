import { useFocusEffect } from "expo-router";
import { History, PackageSearch, Search, X } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Keyboard, TextInput, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DietMark, ProductRow } from "@/components/product";
import { TAB_BAR_SPACE } from "@/components/tab-bar";
import { Chip, EmptyState, Skeleton, Tappable, Txt } from "@/components/ui";
import { useSearch } from "@/lib/queries";
import { storage } from "@/lib/storage";
import { fonts, radius, space, useTheme } from "@/theme";

const SUGGESTED = ["amul milk", "maggi", "atta", "butter", "chips", "toothpaste", "coffee", "biscuits"];
const RECENT_KEY = "aisle.recentSearches";

export default function SearchScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    void storage.get(RECENT_KEY).then((v) => v && setRecent(JSON.parse(v)));
  }, []);

  // Focus the box whenever the tab is opened — the shopper came here to type.
  useFocusEffect(
    useCallback(() => {
      const t = setTimeout(() => inputRef.current?.focus(), 250);
      return () => clearTimeout(t);
    }, []),
  );

  const { data, isFetching, isLoading } = useSearch(debounced, vegOnly ? "veg" : null);
  const results = data?.results ?? [];

  const remember = (term: string) => {
    const t = term.trim().toLowerCase();
    if (t.length < 2) return;
    const next = [t, ...recent.filter((r) => r !== t)].slice(0, 8);
    setRecent(next);
    void storage.set(RECENT_KEY, JSON.stringify(next));
  };

  const searching = debounced.length >= 2;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.md }}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <Txt variant="title">Find a product</Txt>
        <View style={{ height: 52, borderRadius: radius.lg, backgroundColor: c.surface, borderWidth: 1.5, borderColor: q ? c.primary : c.border, flexDirection: "row", alignItems: "center", paddingHorizontal: space.md, gap: space.sm }}>
          <Search size={20} color={c.inkFaint} />
          <TextInput
            ref={inputRef}
            value={q}
            onChangeText={setQ}
            onSubmitEditing={() => remember(q)}
            placeholder="Amul milk, atta, toothpaste…"
            placeholderTextColor={c.inkFaint}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel="Search products"
            style={{ flex: 1, height: "100%", fontFamily: fonts.body, fontSize: 16, color: c.ink }}
          />
          {q.length > 0 && (
            <Tappable onPress={() => setQ("")} hitSlop={12} accessibilityLabel="Clear search">
              <X size={20} color={c.inkFaint} />
            </Tappable>
          )}
        </View>
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Chip label="Veg only" active={vegOnly} onPress={() => setVegOnly((v) => !v)} icon={<DietMark mark="veg" size={14} />} />
        </View>
      </View>

      {!searching ? (
        <Animated.View entering={FadeIn} style={{ padding: space.lg, gap: space.xl }}>
          {recent.length > 0 && (
            <View style={{ gap: space.md }}>
              <Txt variant="label" tone="faint">Recent</Txt>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
                {recent.map((r) => <Chip key={r} label={r} onPress={() => setQ(r)} icon={<History size={14} color={c.inkFaint} />} />)}
              </View>
            </View>
          )}
          <View style={{ gap: space.md }}>
            <Txt variant="label" tone="faint">Popular searches</Txt>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
              {SUGGESTED.map((s) => <Chip key={s} label={s} onPress={() => setQ(s)} />)}
            </View>
          </View>
          <Txt variant="caption" tone="faint">Tip: Hindi words work too — try “doodh”, “dahi” or “chawal”.</Txt>
        </Animated.View>
      ) : (
        <FlatList
          data={results}
          keyExtractor={(p) => p.id}
          keyboardShouldPersistTaps="handled"
          onScrollBeginDrag={Keyboard.dismiss}
          contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: TAB_BAR_SPACE + insets.bottom }}
          ListHeaderComponent={
            results.length > 0 ? (
              <Txt variant="caption" tone="faint" style={{ marginBottom: 4 }}>
                {results.length} result{results.length === 1 ? "" : "s"}{isFetching ? " · updating…" : ""} · in-stock items first
              </Txt>
            ) : null
          }
          renderItem={({ item }) => (
            <View onTouchStart={() => remember(debounced)}>
              <ProductRow card={item} via="search" />
            </View>
          )}
          ListEmptyComponent={
            isLoading || isFetching ? (
              <View style={{ gap: space.md }}>{[0, 1, 2, 3].map((i) => <Skeleton key={i} height={102} />)}</View>
            ) : (
              <EmptyState
                icon={<PackageSearch size={28} color={c.inkMuted} />}
                title={`No “${debounced}” in this store`}
                body="We've passed your search on to the store team — items people look for and can't find are what they stock next."
              />
            )
          }
        />
      )}
    </View>
  );
}
