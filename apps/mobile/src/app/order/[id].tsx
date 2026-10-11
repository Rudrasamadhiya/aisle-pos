import { router, useLocalSearchParams } from "expo-router";
import { ChevronLeft, Crown, QrCode, RotateCcw } from "lucide-react-native";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ProductImage } from "@/components/product";
import { Badge, Button, Card, ErrorState, Skeleton, Tappable, Txt } from "@/components/ui";
import { dateTime, rupees } from "@/lib/format";
import { success } from "@/lib/haptics";
import { useOrder, useReorder } from "@/lib/queries";
import { fonts, space, useTheme } from "@/theme";

const METHOD: Record<string, string> = { upi: "UPI", cash: "Cash", card: "Card", loyalty_points: "Points", wallet: "Wallet", store_credit: "Store credit" };

export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { data: o, isLoading, error, refetch } = useOrder(id);
  const reorder = useReorder();

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ paddingTop: insets.top + space.sm, paddingHorizontal: space.md, flexDirection: "row", alignItems: "center", gap: space.sm }}>
        <Tappable onPress={() => (router.canGoBack() ? router.back() : router.replace("/account"))} hitSlop={10} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
          <ChevronLeft size={26} color={c.ink} />
        </Tappable>
        <Txt variant="title">Receipt</Txt>
      </View>

      {error && <ErrorState message={(error as Error).message} onRetry={() => void refetch()} />}
      {isLoading && <View style={{ padding: space.lg, gap: space.md }}>{[0, 1, 2].map((i) => <Skeleton key={i} height={80} />)}</View>}

      {o && (
        <ScrollView contentContainerStyle={{ padding: space.lg, paddingBottom: insets.bottom + 110, gap: space.lg }}>
          <Card style={{ gap: 4 }}>
            <Txt variant="caption" tone="faint">{o.storeName}</Txt>
            <Txt variant="heading">{dateTime(o.completedAt)}</Txt>
            <Txt variant="caption" tone="muted">{o.billNumber}</Txt>
            <View style={{ flexDirection: "row", gap: 6, marginTop: 6 }}>
              {o.usedExpressCheckout && <Badge tone="info" label="Express QR checkout" icon={<QrCode size={11} color={c.info} />} />}
              {o.status !== "completed" && <Badge tone="danger" label={o.status} />}
            </View>
          </Card>

          <Card padded={false}>
            {o.items.map((i, idx) => (
              <Tappable key={`${i.productId}-${idx}`} onPress={() => router.push(`/product/${i.productId}`)} style={{ flexDirection: "row", gap: space.md, padding: space.md, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: c.border }}>
                <ProductImage uri={i.imageUrl} size={48} />
                <View style={{ flex: 1 }}>
                  <Txt variant="caption" numberOfLines={2} style={{ fontFamily: fonts.bodyMedium, color: c.ink }}>{i.name}</Txt>
                  <Txt variant="caption" tone="faint">{i.quantity} × {rupees(i.unitPrice)}{i.discount > 0 ? ` · offer −${rupees(i.discount)}` : ""}</Txt>
                </View>
                <Txt variant="price" style={{ fontSize: 14 }}>{rupees(i.lineTotal)}</Txt>
              </Tappable>
            ))}
          </Card>

          <Card style={{ gap: space.sm }}>
            <Row label="Items" value={rupees(o.subtotal)} />
            {o.discounts > 0 && <Row label="Offers" value={`−${rupees(o.discounts)}`} />}
            {o.bags > 0 && <Row label={`Carry bags × ${o.bags}`} value="incl." />}
            <Row label="GST included" value={rupees(o.tax)} faint />
            {o.roundOff !== 0 && <Row label="Round off" value={rupees(o.roundOff)} faint />}
            <View style={{ height: 1, backgroundColor: c.border }} />
            <Row label="Total paid" value={rupees(o.total)} bold />
            <Txt variant="caption" tone="faint">Paid by {o.payments.map((p) => `${METHOD[p.method] ?? p.method} ${rupees(p.amount)}`).join(" + ")}</Txt>
            {o.pointsEarned > 0 && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 }}>
                <Crown size={14} color={c.accent} />
                <Txt variant="caption" tone="accent" style={{ fontFamily: fonts.bodyBold }}>+{o.pointsEarned} points earned</Txt>
              </View>
            )}
          </Card>
        </ScrollView>
      )}

      {o && (
        <View style={{ position: "absolute", left: space.lg, right: space.lg, bottom: insets.bottom + space.lg }}>
          <Button
            title="Buy all of these again"
            size="lg"
            loading={reorder.isPending}
            icon={<RotateCcw size={18} color={c.onPrimary} />}
            onPress={() => reorder.mutate(o.id, { onSuccess: () => { success(); router.push("/cart"); } })}
          />
        </View>
      )}
    </View>
  );
}

function Row({ label, value, bold, faint }: { label: string; value: string; bold?: boolean; faint?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      <Txt variant={bold ? "bodyStrong" : "caption"} tone={faint ? "faint" : "muted"}>{label}</Txt>
      <Txt variant={bold ? "priceLarge" : "price"} tone={faint ? "faint" : "ink"} style={bold ? { fontSize: 22 } : { fontSize: 14 }}>{value}</Txt>
    </View>
  );
}
