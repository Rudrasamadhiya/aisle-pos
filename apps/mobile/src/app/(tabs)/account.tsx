import { useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router } from "expo-router";
import { ChevronRight, Crown, LogOut, QrCode, Receipt, RotateCcw, Settings, UserRound } from "lucide-react-native";
import { useState } from "react";
import { Alert, Platform, RefreshControl, ScrollView, TextInput, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";
import { TAB_BAR_SPACE } from "@/components/tab-bar";
import { Badge, Button, Card, EmptyState, Skeleton, Tappable, Txt } from "@/components/ui";
import { api } from "@/lib/api";
import { dateTime, rupees, TIER_LABEL } from "@/lib/format";
import { success } from "@/lib/haptics";
import { qk, useMe, useOrders, useReorder } from "@/lib/queries";
import { useSession } from "@/lib/session";
import type { Profile } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

export default function AccountScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { customer, signOut } = useSession();
  const me = useMe();
  const orders = useOrders();

  if (!customer) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top + space.lg }}>
        <EmptyState
          icon={<UserRound size={28} color={c.inkMuted} />}
          title="Your orders and rewards"
          body="Sign in with your mobile number to see past bills, re-order in one tap and earn points every time you shop. Shopping and checkout work without signing in too."
          action={<Button title="Sign in with phone" onPress={() => router.push("/login")} />}
        />
        <SettingsLink />
      </View>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ paddingTop: insets.top + space.md, paddingHorizontal: space.lg, paddingBottom: TAB_BAR_SPACE + insets.bottom, gap: space.lg }}
      refreshControl={<RefreshControl refreshing={me.isRefetching || orders.isRefetching} onRefresh={() => void Promise.all([me.refetch(), orders.refetch()])} tintColor={c.primary} />}
    >
      <Txt variant="title">Account</Txt>

      {me.data ? <MemberCard profile={me.data} /> : <Skeleton height={180} />}
      {me.data && !me.data.customer.name && <NamePrompt />}

      <View style={{ gap: space.md }}>
        <Txt variant="heading">Past orders</Txt>
        {orders.isLoading && [0, 1, 2].map((i) => <Skeleton key={i} height={96} />)}
        {orders.data?.length === 0 && (
          <Card><EmptyState icon={<Receipt size={26} color={c.inkMuted} />} title="No orders yet" body="Bills paid while signed in show up here." /></Card>
        )}
        {orders.data?.map((o, i) => <OrderCard key={o.id} order={o} index={i} />)}
      </View>

      <SettingsLink />
      <Button
        title="Sign out"
        variant="ghost"
        icon={<LogOut size={18} color={c.primary} />}
        onPress={() => Alert.alert("Sign out?", "Your cart stays on this phone.", [{ text: "Cancel", style: "cancel" }, { text: "Sign out", style: "destructive", onPress: () => void signOut() }])}
      />
    </ScrollView>
  );
}

function MemberCard({ profile }: { profile: Profile }) {
  const { c } = useTheme();
  const { customer, tier } = profile;
  const r = 34;
  const len = 2 * Math.PI * r;
  return (
    <Card style={{ gap: space.lg, backgroundColor: c.primary, borderColor: c.primary }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.lg }}>
        <View style={{ width: 80, height: 80, alignItems: "center", justifyContent: "center" }} accessibilityLabel={`${Math.round(tier.progress * 100)}% of the way to ${tier.next ?? "the top tier"}`}>
          <Svg width={80} height={80} style={{ position: "absolute" }}>
            <Circle cx={40} cy={40} r={r} stroke="rgba(255,255,255,0.25)" strokeWidth={6} fill="none" />
            <Circle cx={40} cy={40} r={r} stroke="#FDE68A" strokeWidth={6} fill="none" strokeDasharray={`${len}`} strokeDashoffset={len * (1 - tier.progress)} strokeLinecap="round" transform="rotate(-90 40 40)" />
          </Svg>
          <Crown size={28} color="#FDE68A" />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="title" style={{ color: c.onPrimary }}>{customer.name ?? "Aisle member"}</Txt>
          <Txt variant="caption" style={{ color: c.onPrimary, opacity: 0.8 }}>{customer.phone.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2")}</Txt>
          <View style={{ alignSelf: "flex-start", marginTop: 6, backgroundColor: "rgba(255,255,255,0.18)", borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Txt variant="caption" style={{ color: c.onPrimary, fontFamily: fonts.bodyBold }}>{TIER_LABEL[customer.tier] ?? customer.tier} tier</Txt>
          </View>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: space.md }}>
        <Stat label="Points" value={customer.points.toLocaleString("en-IN")} sub={`worth ${rupees(customer.points * 25)}`} />
        <Stat label="Visits" value={String(customer.visits ?? 0)} />
        <Stat label="Spent" value={rupees(customer.lifetimeSpend ?? 0, { whole: true })} />
      </View>
      {tier.next && (
        <Txt variant="caption" style={{ color: c.onPrimary, opacity: 0.9 }}>
          Spend {rupees(tier.remaining, { whole: true })} more to reach {TIER_LABEL[tier.next]} — earn points faster and unlock member offers.
        </Txt>
      )}
    </Card>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: "rgba(255,255,255,0.12)", borderRadius: radius.md, padding: space.md }}>
      <Txt variant="caption" style={{ color: c.onPrimary, opacity: 0.8 }}>{label}</Txt>
      <Txt variant="price" style={{ color: c.onPrimary, fontSize: 17 }} numberOfLines={1} adjustsFontSizeToFit>{value}</Txt>
      {sub && <Txt variant="caption" style={{ color: c.onPrimary, opacity: 0.75, fontSize: 11 }}>{sub}</Txt>}
    </View>
  );
}

function OrderCard({ order, index }: { order: import("@/lib/types").OrderSummary; index: number }) {
  const { c } = useTheme();
  const reorder = useReorder();
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 6) * 40)}>
      <Tappable onPress={() => router.push(`/order/${order.id}`)} accessibilityRole={Platform.OS === "web" ? undefined : "button"} accessibilityLabel={`Order ${order.billNumber}, ${rupees(order.grandTotal)}`}>
        <Card style={{ gap: space.md }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ flex: 1 }}>
              <Txt variant="bodyStrong">{order.completedAt ? dateTime(order.completedAt) : "—"}</Txt>
              <Txt variant="caption" tone="faint">{order.itemCount} items · {order.billNumber}</Txt>
            </View>
            <Txt variant="price" style={{ fontSize: 17 }}>{rupees(order.grandTotal)}</Txt>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            {order.thumbnails.slice(0, 4).map((t, i) => (
              <View key={t + i} style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: "#fff", borderWidth: 2, borderColor: c.surface, marginLeft: i === 0 ? 0 : -10, overflow: "hidden" }}>
                <Image source={{ uri: t }} style={{ width: "100%", height: "100%" }} contentFit="contain" />
              </View>
            ))}
            <View style={{ flex: 1 }} />
            {order.usedExpressCheckout && <Badge tone="info" label="Express" icon={<QrCode size={11} color={c.info} />} />}
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            {order.savings > 0 ? <Txt variant="caption" tone="accent" style={{ fontFamily: fonts.bodyBold }}>Saved {rupees(order.savings)}</Txt> : <View />}
            <Button
              title="Buy again"
              variant="secondary"
              loading={reorder.isPending && reorder.variables === order.id}
              icon={<RotateCcw size={15} color={c.ink} />}
              onPress={() =>
                reorder.mutate(order.id, {
                  onSuccess: () => {
                    success();
                    router.push("/cart");
                  },
                })
              }
              style={{ minHeight: 40, paddingHorizontal: 14 }}
            />
          </View>
        </Card>
      </Tappable>
    </Animated.View>
  );
}

function NamePrompt() {
  const { c } = useTheme();
  const qc = useQueryClient();
  const { customer, setCustomer } = useSession();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card style={{ gap: space.md }}>
      <Txt variant="heading">What should we call you?</Txt>
      <TextInput value={name} onChangeText={setName} placeholder="Your name" placeholderTextColor={c.inkFaint} autoComplete="name" textContentType="name" accessibilityLabel="Your name" style={{ height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, paddingHorizontal: space.md, fontFamily: fonts.body, fontSize: 16, color: c.ink }} />
      <Button
        title="Save"
        loading={busy}
        disabled={name.trim().length < 2}
        onPress={async () => {
          setBusy(true);
          try {
            await api("/me", { method: "PATCH", body: { name: name.trim() } });
            if (customer) setCustomer({ ...customer, name: name.trim() });
            await qc.invalidateQueries({ queryKey: qk.me });
          } finally {
            setBusy(false);
          }
        }}
      />
    </Card>
  );
}

function SettingsLink() {
  const { c } = useTheme();
  return (
    <Tappable onPress={() => router.push("/settings")} accessibilityRole="button" style={{ marginHorizontal: space.lg }}>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
        <Settings size={20} color={c.inkMuted} />
        <View style={{ flex: 1 }}>
          <Txt variant="bodyStrong">App settings</Txt>
          <Txt variant="caption" tone="faint">Store server, connection check</Txt>
        </View>
        <ChevronRight size={18} color={c.inkFaint} />
      </Card>
    </Tappable>
  );
}

