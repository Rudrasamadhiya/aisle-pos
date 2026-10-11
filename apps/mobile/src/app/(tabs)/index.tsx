import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { ChevronRight, Cookie, Crown, CupSoda, Gift, Map as MapIcon, MapPin, Milk, QrCode, ScanBarcode, Search, Snowflake, Soup, Sparkles, Sunrise, Wheat, type LucideIcon } from "lucide-react-native";
import { FlatList, RefreshControl, ScrollView, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProductTile } from "@/components/product";
import { TAB_BAR_SPACE } from "@/components/tab-bar";
import { Card, ErrorState, SectionHeader, Skeleton, Tappable, Txt } from "@/components/ui";
import { rupees, TIER_LABEL } from "@/lib/format";
import { useCart, useHome, useStoreInfo } from "@/lib/queries";
import { centred, useLayout } from "@/lib/layout";
import { useSession } from "@/lib/session";
import type { ProductCard } from "@/lib/types";
import { departmentTint, fonts, radius, space, useTheme } from "@/theme";

const DEPT_ICON: Record<string, LucideIcon> = { milk: Milk, cookie: Cookie, sunrise: Sunrise, "cup-soda": CupSoda, wheat: Wheat, soup: Soup, snowflake: Snowflake, sparkles: Sparkles };

function openUntil(hours: { day: number; open: string; close: string }[] | undefined) {
  const now = new Date();
  const today = hours?.find((h) => h.day === now.getDay());
  if (!today) return null;
  const [ch, cm] = today.close.split(":").map(Number);
  const [oh, om] = today.open.split(":").map(Number);
  const mins = now.getHours() * 60 + now.getMinutes();
  const open = mins >= oh! * 60 + om! && mins < ch! * 60 + cm!;
  const fmt = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
  return open ? `Open till ${fmt(ch!)}` : `Opens at ${fmt(oh!)}`;
}

export default function Home() {
  const { c, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { customer } = useSession();
  const store = useStoreInfo();
  const home = useHome();
  const cart = useCart();
  const units = cart.data?.cart.unitCount ?? 0;
  // Department tiles sized in exact pixels so rounding never wraps one: four per row on a phone, eight on a wide screen.
  const { content } = useLayout();
  const perRow = content >= 760 ? 8 : 4;
  const tile = Math.floor((Math.min(content, perRow === 8 ? content : 600) - space.lg * 2 - space.md * (perRow - 1)) / perRow);

  const refresh = () => Promise.all([home.refetch(), store.refetch(), cart.refetch()]);
  const name = home.data?.greetingName ?? customer?.name?.split(" ")[0];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={[centred, { paddingTop: insets.top + space.md, paddingBottom: TAB_BAR_SPACE + insets.bottom }]}
      refreshControl={<RefreshControl refreshing={home.isRefetching} onRefresh={refresh} tintColor={c.primary} />}
    >
      {/* Store header */}
      <View style={{ paddingHorizontal: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <MapPin size={14} color={c.primary} />
            <Txt variant="caption" tone="primary" style={{ fontFamily: fonts.bodyBold }} numberOfLines={1}>
              {store.data?.store.name ?? "Finding your store…"}
            </Txt>
          </View>
          <Txt variant="caption" tone="faint">{openUntil(store.data?.store.openingHours) ?? " "}</Txt>
        </View>
        {customer && (
          <Tappable onPress={() => router.push("/account")} accessibilityLabel="Your account" style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.accentSoft, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6 }}>
            <Crown size={14} color={c.accent} />
            <Txt variant="caption" tone="accent" style={{ fontFamily: fonts.bodyBold }}>{customer.points.toLocaleString("en-IN")} pts</Txt>
          </Tappable>
        )}
      </View>

      <View style={{ paddingHorizontal: space.lg, marginTop: space.lg }}>
        <Txt variant="display">{name ? `Namaste, ${name}` : "What are you\nlooking for?"}</Txt>
      </View>

      {/* Search */}
      <Tappable onPress={() => router.push("/search")} accessibilityRole="search" accessibilityLabel="Search products" style={{ marginHorizontal: space.lg, marginTop: space.lg, height: 54, borderRadius: radius.lg, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, gap: space.md }}>
        <Search size={20} color={c.inkFaint} />
        <Txt tone="faint" style={{ flex: 1 }}>Search “amul milk”, “atta”, “maggi”…</Txt>
        <View style={{ width: 1, height: 24, backgroundColor: c.border }} />
        <Tappable onPress={() => router.push("/scan")} hitSlop={10} accessibilityLabel="Scan a barcode">
          <ScanBarcode size={22} color={c.primary} />
        </Tappable>
      </Tappable>

      {/* Store map entry */}
      <Tappable onPress={() => router.push("/map")} accessibilityRole="button" accessibilityLabel="Find it in store: open the store map" style={{ marginHorizontal: space.lg, marginTop: space.md, flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md, borderRadius: radius.lg, backgroundColor: c.primarySoft }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
          <MapIcon size={20} color={c.onPrimary} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt variant="bodyStrong">Find it in store</Txt>
          <Txt variant="caption" tone="muted">Store map, aisle directory and the exact shelf for any product</Txt>
        </View>
        <ChevronRight size={20} color={c.primary} />
      </Tappable>

      {/* Express checkout hero */}
      <Animated.View entering={FadeInDown.duration(380)} style={{ marginHorizontal: space.lg, marginTop: space.xl }}>
        <Tappable onPress={() => router.push(units > 0 ? "/checkout" : "/scan")} accessibilityRole="button">
          <LinearGradient colors={isDark ? ["#065F46", "#064E3B", "#022C22"] : ["#059669", "#047857", "#065F46"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ borderRadius: radius.xl, padding: space.xl, overflow: "hidden" }}>
            <View style={{ position: "absolute", right: -30, top: -30, width: 160, height: 160, borderRadius: 80, backgroundColor: "rgba(255,255,255,0.08)" }} />
            <View style={{ position: "absolute", right: 30, bottom: -50, width: 120, height: 120, borderRadius: 60, backgroundColor: "rgba(163,230,53,0.15)" }} />
            {units > 0 ? (
              <>
                <Txt variant="label" style={{ color: "#A7F3D0" }}>Your trolley</Txt>
                <Txt variant="title" style={{ color: "#fff", marginTop: 6 }}>{units} item{units === 1 ? "" : "s"} · {rupees(cart.data?.quote?.total ?? cart.data?.cart.estimatedTotal ?? 0)}</Txt>
                <Txt variant="caption" style={{ color: "#D1FAE5", marginTop: 4 }}>Show your cart QR at any counter — the cashier won’t need to scan a thing.</Txt>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: space.lg, alignSelf: "flex-start", backgroundColor: "#fff", borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10 }}>
                  <QrCode size={18} color="#047857" />
                  <Txt variant="bodyStrong" style={{ color: "#047857" }}>Show checkout QR</Txt>
                </View>
              </>
            ) : (
              <>
                <Txt variant="label" style={{ color: "#A7F3D0" }}>Skip the billing queue</Txt>
                <Txt variant="title" style={{ color: "#fff", marginTop: 6 }}>Scan as you shop.{"\n"}Pay in seconds.</Txt>
                <View style={{ marginTop: space.md, gap: 6 }}>
                  {["Scan or search items as you pick them", "See the exact shelf and live price", "Show one QR at the counter and pay"].map((s, i) => (
                    <View key={s} style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                      <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" }}>
                        <Txt variant="caption" style={{ color: "#fff", fontFamily: fonts.bodyBold }}>{i + 1}</Txt>
                      </View>
                      <Txt variant="caption" style={{ color: "#ECFDF5" }}>{s}</Txt>
                    </View>
                  ))}
                </View>
              </>
            )}
          </LinearGradient>
        </Tappable>
      </Animated.View>

      {home.error && <ErrorState message={(home.error as Error).message} onRetry={() => void refresh()} />}

      {/* Offers */}
      {home.data && home.data.offers.length > 0 && (
        <View style={{ marginTop: space.xxl }}>
          <SectionHeader title="Offers today" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}>
            {home.data.offers.map((o) => (
              <View key={o.id} style={{ width: 230, padding: space.lg, borderRadius: radius.lg, backgroundColor: c.accentSoft, gap: 6 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Gift size={16} color={c.accent} />
                  {o.membersOnly && <Txt variant="caption" tone="accent" style={{ fontFamily: fonts.bodyBold, textTransform: "capitalize" }}>{o.membersOnly}+ members</Txt>}
                </View>
                <Txt variant="heading" numberOfLines={2}>{o.name}</Txt>
                <Txt variant="caption" tone="muted" numberOfLines={1}>{o.scope}</Txt>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Departments */}
      <View style={{ marginTop: space.xxl }}>
        <SectionHeader title="Shop by aisle" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: space.lg, gap: space.md }}>
          {store.isLoading && Array.from({ length: 8 }, (_, i) => <Skeleton key={i} width={tile} height={tile + 30} />)}
          {store.data?.departments.map((d) => {
            const Icon = DEPT_ICON[d.icon ?? ""] ?? Sparkles;
            const tint = departmentTint[d.color ?? "sky"] ?? departmentTint.sky!;
            return (
              <Tappable key={d.id} onPress={() => router.push(`/category/${d.slug}`)} accessibilityRole="button" accessibilityLabel={d.name} style={{ width: tile, alignItems: "center", gap: 6 }}>
                <View style={{ width: "100%", aspectRatio: 1, borderRadius: radius.lg, backgroundColor: isDark ? tint.dark : tint.light, alignItems: "center", justifyContent: "center" }}>
                  <Icon size={28} color={tint.ink} strokeWidth={1.8} />
                </View>
                <Txt variant="caption" numberOfLines={2} style={{ textAlign: "center", fontSize: 12, lineHeight: 15, fontFamily: fonts.bodyMedium }}>{d.name}</Txt>
              </Tappable>
            );
          })}
        </View>
      </View>

      <Rail title="Today's deals" items={home.data?.deals} loading={home.isLoading} via="recommendation" />
      {home.data && home.data.buyAgain.length > 0 && <Rail title="Buy again" items={home.data.buyAgain} via="reorder" />}
      <Rail title="Popular this week" items={home.data?.popular} loading={home.isLoading} via="recommendation" />

      {/* Loyalty */}
      <View style={{ marginHorizontal: space.lg, marginTop: space.xxl }}>
        {customer ? (
          <Card style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
            <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: c.accentSoft, alignItems: "center", justifyContent: "center" }}>
              <Crown size={24} color={c.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt variant="heading">{TIER_LABEL[customer.tier] ?? customer.tier} member</Txt>
              <Txt variant="caption" tone="muted">{customer.points.toLocaleString("en-IN")} points · worth {rupees(customer.points * 25)}</Txt>
            </View>
            <ChevronRight size={20} color={c.inkFaint} />
          </Card>
        ) : (
          <Tappable onPress={() => router.push("/login")} accessibilityRole="button">
            <Card style={{ flexDirection: "row", alignItems: "center", gap: space.lg, borderColor: c.primary, borderWidth: 1, borderStyle: "dashed" }}>
              <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: c.primarySoft, alignItems: "center", justifyContent: "center" }}>
                <Crown size={24} color={c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Txt variant="heading">Earn points on every bill</Txt>
                <Txt variant="caption" tone="muted">Sign in with your phone to save orders and collect rewards.</Txt>
              </View>
              <ChevronRight size={20} color={c.inkFaint} />
            </Card>
          </Tappable>
        )}
      </View>
    </ScrollView>
  );
}

function Rail({ title, items, loading, via }: { title: string; items?: ProductCard[]; loading?: boolean; via: string }) {
  if (!loading && (!items || items.length === 0)) return null;
  return (
    <View style={{ marginTop: space.xxl }}>
      <SectionHeader title={title} />
      {loading ? (
        <View style={{ flexDirection: "row", gap: space.md, paddingHorizontal: space.lg }}>
          {[0, 1].map((i) => <Skeleton key={i} width={160} height={280} />)}
        </View>
      ) : (
        <FlatList
          horizontal
          data={items}
          keyExtractor={(p) => p.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}
          renderItem={({ item }) => <ProductTile card={item} via={via} />}
        />
      )}
    </View>
  );
}
