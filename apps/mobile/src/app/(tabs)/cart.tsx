import { router } from "expo-router";
import { ArrowRight, Footprints, Gift, QrCode, ScanBarcode, Search, ShoppingCart, Sparkles, Trash, TrendingDown, TrendingUp } from "lucide-react-native";
import { Alert, RefreshControl, ScrollView, View } from "react-native";
import Animated, { FadeIn, LinearTransition } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AddControl, DietMark, ProductImage } from "@/components/product";
import { StoreMap } from "@/components/store-map";
import { TAB_BAR_SPACE } from "@/components/tab-bar";
import { Button, Card, EmptyState, ErrorState, Skeleton, Tappable, Txt } from "@/components/ui";
import { rupees } from "@/lib/format";
import { tap } from "@/lib/haptics";
import { useCart, useClearCart, useStoreInfo } from "@/lib/queries";
import type { CartLine } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

export default function CartScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { data, isLoading, error, refetch, isRefetching } = useCart();
  const clear = useClearCart();
  const store = useStoreInfo();

  if (isLoading) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.lg, paddingHorizontal: space.lg, gap: space.md }}>
        <Skeleton height={32} width="50%" />
        {[0, 1, 2].map((i) => <Skeleton key={i} height={96} />)}
      </View>
    );
  }
  if (error) return <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center" }}><ErrorState message={(error as Error).message} onRetry={() => void refetch()} /></View>;

  const cart = data!.cart;
  const quote = data!.quote;
  const lines = cart.lines;

  if (lines.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center", paddingBottom: TAB_BAR_SPACE }}>
        <EmptyState
          icon={<ShoppingCart size={28} color={c.inkMuted} />}
          title="Your cart is empty"
          body="Scan items as you put them in your trolley, or search for what you need. At the counter you'll show one QR instead of having every item scanned."
          action={
            <View style={{ gap: space.sm, width: 240 }}>
              <Button title="Scan a product" onPress={() => router.push("/scan")} icon={<ScanBarcode size={18} color={c.onPrimary} />} />
              <Button title="Search" variant="secondary" onPress={() => router.push("/search")} icon={<Search size={18} color={c.ink} />} />
            </View>
          }
        />
      </View>
    );
  }

  const total = quote?.total ?? cart.estimatedTotal;
  const savings = (quote?.savings ?? cart.savings) || 0;
  const soldOut = lines.filter((l) => l.card?.stock.state === "out_of_stock");

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        contentContainerStyle={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: TAB_BAR_SPACE + 96 + insets.bottom, gap: space.lg }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} tintColor={c.primary} />}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
          <View>
            <Txt variant="title">Your cart</Txt>
            <Txt variant="caption" tone="muted">{cart.unitCount} item{cart.unitCount === 1 ? "" : "s"} · prices update live</Txt>
          </View>
          <Tappable
            hitSlop={10}
            accessibilityLabel="Empty cart"
            onPress={() =>
              Alert.alert("Empty your cart?", "This removes every item from your phone cart.", [
                { text: "Cancel", style: "cancel" },
                { text: "Empty cart", style: "destructive", onPress: () => clear.mutate() },
              ])
            }
            style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 6 }}
          >
            <Trash size={16} color={c.danger} />
            <Txt variant="caption" tone="danger" style={{ fontFamily: fonts.bodyBold }}>Clear</Txt>
          </Tappable>
        </View>

        {/* Walking route */}
        {cart.route.length > 0 && store.data && (
          <Card padded={false} style={{ overflow: "hidden" }}>
            <View style={{ padding: space.lg, paddingBottom: space.md, flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <Footprints size={18} color={c.primary} />
              <View style={{ flex: 1 }}>
                <Txt variant="heading">Your route through the store</Txt>
                <Txt variant="caption" tone="muted" numberOfLines={2}>{cart.route.map((r) => `${r.aisleCode} ${r.aisleName.split(" ")[0]}`).join("  →  ")}</Txt>
              </View>
            </View>
            <StoreMap width={store.data.floorPlan.width} depth={store.data.floorPlan.depth} aisles={store.data.floorPlan.aisles} highlightCodes={cart.route.map((r) => r.aisleCode)} height={150} />
          </Card>
        )}

        {soldOut.length > 0 && (
          <Card style={{ backgroundColor: c.dangerSoft, borderColor: c.danger }}>
            <Txt variant="bodyStrong" tone="danger">{soldOut.length} item{soldOut.length === 1 ? " has" : "s have"} just sold out</Txt>
            <Txt variant="caption" tone="muted">They won’t be billed. Remove them or ask staff about restocking.</Txt>
          </Card>
        )}

        <Animated.View layout={LinearTransition} style={{ gap: space.md }}>
          {lines.map((l) => <Line key={l.productId} line={l} discount={quote?.lineDiscounts[l.productId] ?? 0} />)}
        </Animated.View>

        {/* Offers and nudges */}
        {quote && (quote.promotions.length > 0 || quote.nudges.length > 0) && (
          <View style={{ gap: space.sm }}>
            {quote.promotions.map((p) => (
              <Animated.View key={p.code} entering={FadeIn} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: c.primarySoft, borderRadius: radius.md, padding: space.md }}>
                <Gift size={18} color={c.primary} />
                <Txt variant="bodyStrong" style={{ flex: 1, color: c.primary, fontSize: 14 }}>{p.name}</Txt>
                <Txt variant="price" tone="primary">−{rupees(p.discount)}</Txt>
              </Animated.View>
            ))}
            {quote.nudges.map((n) => (
              <View key={n.message} style={{ flexDirection: "row", alignItems: "center", gap: space.sm, backgroundColor: c.accentSoft, borderRadius: radius.md, padding: space.md }}>
                <Sparkles size={18} color={c.accent} />
                <Txt variant="caption" style={{ flex: 1, color: c.accent, fontFamily: fonts.bodyBold }}>{n.message}</Txt>
              </View>
            ))}
          </View>
        )}

        {/* Summary */}
        <Card style={{ gap: space.sm }}>
          <Row label="Items" value={rupees(cart.subtotal)} />
          {quote && quote.discounts > 0 && <Row label="Offers" value={`−${rupees(quote.discounts)}`} tone="primary" />}
          <Row label="Includes GST" value={rupees(quote?.tax ?? cart.estimatedTax)} faint />
          <View style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />
          <Row label="To pay at the counter" value={rupees(total)} bold />
          {savings > 0 && (
            <View style={{ alignSelf: "flex-start", marginTop: 4, backgroundColor: c.accentSoft, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Txt variant="caption" tone="accent" style={{ fontFamily: fonts.bodyBold }}>You save {rupees(savings)} on MRP</Txt>
            </View>
          )}
          <Txt variant="caption" tone="faint" style={{ marginTop: 4 }}>Final amount is confirmed at the till. Carry bags are ₹5 each if you need one.</Txt>
        </Card>
      </ScrollView>

      {/* Checkout bar */}
      <View style={{ position: "absolute", left: space.lg, right: space.lg, bottom: TAB_BAR_SPACE + insets.bottom - 18 }}>
        <Tappable
          onPress={() => {
            tap();
            router.push("/checkout");
          }}
          accessibilityRole="button"
          accessibilityLabel={`Check out, ${rupees(total)}`}
          style={{ height: 60, borderRadius: radius.lg, backgroundColor: c.primary, flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, gap: space.md, shadowColor: c.primary, shadowOpacity: 0.35, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 8 }}
        >
          <QrCode size={22} color={c.onPrimary} />
          <View style={{ flex: 1 }}>
            <Txt variant="bodyStrong" tone="onPrimary">Check out at the counter</Txt>
            <Txt variant="caption" style={{ color: c.onPrimary, opacity: 0.85 }}>Show one QR — no item scanning</Txt>
          </View>
          <Txt variant="price" tone="onPrimary" style={{ fontSize: 18 }}>{rupees(total)}</Txt>
          <ArrowRight size={20} color={c.onPrimary} />
        </Tappable>
      </View>
    </View>
  );
}

function Line({ line, discount }: { line: CartLine; discount: number }) {
  const { c } = useTheme();
  const card = line.card;
  const out = card?.stock.state === "out_of_stock";
  const up = line.livePrice > line.unitPriceSnapshot;
  return (
    <Tappable onPress={() => card && router.push(`/product/${card.id}`)} style={{ flexDirection: "row", gap: space.md, padding: space.md, backgroundColor: c.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: out ? c.danger : c.border, opacity: out ? 0.7 : 1 }}>
      <ProductImage uri={card?.imageUrl ?? line.imageUrlSnapshot} size={68} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          <View style={{ paddingTop: 3 }}><DietMark mark={card?.dietaryMark} size={12} /></View>
          <Txt variant="bodyStrong" numberOfLines={2} style={{ flex: 1, fontSize: 14, lineHeight: 19 }}>{card?.name ?? line.nameSnapshot}</Txt>
        </View>
        {line.priceChanged && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {up ? <TrendingUp size={13} color={c.warning} /> : <TrendingDown size={13} color={c.primary} />}
            <Txt variant="caption" style={{ color: up ? c.warning : c.primary, fontFamily: fonts.bodyBold, fontSize: 12 }}>
              Price {up ? "went up" : "dropped"} from {rupees(line.unitPriceSnapshot)}
            </Txt>
          </View>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 2 }}>
          <View>
            <Txt variant="price">{rupees(line.lineTotal - discount)}</Txt>
            {discount > 0 ? <Txt variant="caption" tone="primary" style={{ fontSize: 12 }}>offer −{rupees(discount)}</Txt> : <Txt variant="caption" tone="faint" style={{ fontSize: 12 }}>{rupees(line.livePrice)} each</Txt>}
          </View>
          {card ? <AddControl card={card} via="manual" compact /> : null}
        </View>
      </View>
    </Tappable>
  );
}

function Row({ label, value, bold, faint, tone }: { label: string; value: string; bold?: boolean; faint?: boolean; tone?: "primary" }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
      <Txt variant={bold ? "bodyStrong" : "body"} tone={faint ? "faint" : tone ?? "muted"} style={{ fontSize: bold ? 16 : 14 }}>{label}</Txt>
      <Txt variant={bold ? "priceLarge" : "price"} tone={faint ? "faint" : tone ?? "ink"} style={bold ? { fontSize: 24 } : { fontSize: 15 }}>{value}</Txt>
    </View>
  );
}
