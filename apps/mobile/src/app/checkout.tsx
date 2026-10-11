import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { Check, CircleCheckBig, Crown, Receipt, RefreshCw, ScanLine, Timer, X } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import Animated, { Easing, FadeIn, FadeInDown, ZoomIn, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle } from "react-native-svg";
import { Button, Tappable, Txt } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { rupees } from "@/lib/format";
import { success } from "@/lib/haptics";
import { fetchCartStatus, issueCheckoutCode, qk } from "@/lib/queries";
import type { CartStatus } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

type Phase = "loading" | "showing" | "scanned" | "paid" | "error";

export default function Checkout() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();

  // The QR itself. Re-issued shortly before it expires — but never once the
  // till has scanned it, because a new code would put the cart back in play.
  const codeQ = useQuery({
    queryKey: ["checkout-code"],
    queryFn: issueCheckoutCode,
    staleTime: Infinity,
    gcTime: 0,
    retry: 1,
    refetchInterval: (q) => {
      const d = q.state.data;
      if (!d) return false;
      const till = qc.getQueryData<CartStatus>(["cart-status", d.cartId])?.status;
      if (till === "handed_off" || till === "checked_out") return false;
      return Math.max(1000, new Date(d.expiresAt).getTime() - Date.now() - 4000);
    },
  });
  const code = codeQ.data ?? null;

  // The till's view of this cart: active -> handed_off (scanned) -> checked_out (paid).
  const statusQ = useQuery({
    queryKey: ["cart-status", code?.cartId],
    queryFn: () => fetchCartStatus(code!.cartId),
    enabled: Boolean(code),
    gcTime: 0,
    refetchInterval: (q) => (q.state.data?.status === "checked_out" ? false : 2000),
    // Keep listening even if the shopper glances at a notification mid-checkout.
    refetchIntervalInBackground: true,
  });
  const till = statusQ.data;
  const bill = till?.bill ?? null;
  const phase: Phase =
    till?.status === "checked_out" ? "paid" : till?.status === "handed_off" ? "scanned" : codeQ.isError && !code ? "error" : code ? "showing" : "loading";
  const error = codeQ.error instanceof ApiError ? codeQ.error.message : codeQ.error ? "Couldn’t create your checkout code." : null;

  // A ticking clock for the countdown (state set from the interval callback only).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secondsLeft = code ? Math.max(0, Math.round((new Date(code.expiresAt).getTime() - now) / 1000)) : 0;

  // Side effects of reaching a new phase: a haptic, and fresh data everywhere once paid.
  useEffect(() => {
    if (phase === "scanned") success();
    if (phase === "paid") {
      success();
      void qc.invalidateQueries({ queryKey: qk.cart });
      void qc.invalidateQueries({ queryKey: qk.orders });
      void qc.invalidateQueries({ queryKey: qk.me });
      void qc.invalidateQueries({ queryKey: ["home"] });
    }
  }, [phase, qc]);

  const issue = () => void codeQ.refetch();

  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));

  return (
    <View style={{ flex: 1, backgroundColor: phase === "paid" ? c.primary : c.bg, paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.lg }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.lg }}>
        {phase !== "paid" && (
          <Tappable onPress={close} accessibilityLabel="Close" hitSlop={12} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.raised, alignItems: "center", justifyContent: "center" }}>
            <X size={22} color={c.ink} />
          </Tappable>
        )}
      </View>

      {phase === "loading" && (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.md }}>
          <ActivityIndicator size="large" color={c.primary} />
          <Txt tone="muted">Preparing your checkout code…</Txt>
        </View>
      )}

      {phase === "error" && (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: space.xxl, gap: space.lg }}>
          <Txt variant="title" style={{ textAlign: "center" }}>Can’t check out yet</Txt>
          <Txt tone="muted" style={{ textAlign: "center" }}>{error}</Txt>
          <Button title="Try again" onPress={issue} icon={<RefreshCw size={18} color={c.onPrimary} />} />
        </View>
      )}

      {(phase === "showing" || phase === "scanned") && code && (
        <View style={{ flex: 1, alignItems: "center", paddingHorizontal: space.xl, gap: space.lg }}>
          <Animated.View entering={FadeInDown.duration(300)} style={{ alignItems: "center", gap: 6 }}>
            <Txt variant="label" tone="primary">Express checkout</Txt>
            <Txt variant="title" style={{ textAlign: "center" }}>{phase === "scanned" ? "Scanned! Pay at the counter" : "Show this to the cashier"}</Txt>
            <Txt variant="caption" tone="muted" style={{ textAlign: "center" }}>
              {phase === "scanned" ? "Your whole cart is on their screen. Pay by UPI, card or cash." : "They scan it once and every item in your cart lands on the bill."}
            </Txt>
          </Animated.View>

          <Animated.View entering={ZoomIn.duration(320)} style={{ padding: space.xl, borderRadius: radius.xl, backgroundColor: "#FFFFFF", alignItems: "center", shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 }}>
            <View style={{ opacity: phase === "scanned" ? 0.12 : 1 }}>
              <QRCode value={code.qr} size={232} ecl="M" color="#0B1F17" backgroundColor="#FFFFFF" />
            </View>
            {phase === "scanned" ? (
              <Animated.View entering={ZoomIn.springify()} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" }}>
                <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: c.primary, alignItems: "center", justifyContent: "center" }}>
                  <Check size={52} color="#fff" strokeWidth={3} />
                </View>
              </Animated.View>
            ) : (
              <ScanHint />
            )}
          </Animated.View>

          <View style={{ flexDirection: "row", gap: space.md }}>
            <Stat icon={<Receipt size={16} color={c.inkMuted} />} label={`${code.itemCount} items`} />
            <Stat icon={<Crown size={16} color={c.accent} />} label={rupees(code.total)} />
            {phase === "showing" && <Countdown seconds={secondsLeft} total={code.ttlSeconds} />}
          </View>

          {phase === "showing" && (
            <Txt variant="caption" tone="faint" style={{ textAlign: "center", maxWidth: 300 }}>
              The code works once and refreshes itself. It contains no personal details. Turn your screen brightness up if the scanner struggles.
            </Txt>
          )}
          {phase === "scanned" && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm }}>
              <ActivityIndicator color={c.primary} />
              <Txt variant="caption" tone="muted">Waiting for payment…</Txt>
            </View>
          )}
        </View>
      )}

      {phase === "paid" && (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: space.xl, gap: space.lg }}>
          <Animated.View entering={ZoomIn.springify().damping(12)}>
            <CircleCheckBig size={96} color="#fff" strokeWidth={1.8} />
          </Animated.View>
          <Animated.View entering={FadeIn.delay(200)} style={{ alignItems: "center", gap: 6 }}>
            <Txt variant="display" style={{ color: "#fff", textAlign: "center" }}>Paid. Thank you!</Txt>
            {bill && <Txt style={{ color: "#D1FAE5", fontFamily: fonts.displayMedium }}>{bill.billNumber}</Txt>}
          </Animated.View>
          {bill && (
            <Animated.View entering={FadeInDown.delay(350)} style={{ width: "100%", backgroundColor: "rgba(255,255,255,0.12)", borderRadius: radius.xl, padding: space.xl, gap: space.md }}>
              <PaidRow label="Total paid" value={rupees(bill.total)} big />
              <PaidRow label="Items" value={String(bill.itemCount)} />
              {bill.savings > 0 && <PaidRow label="You saved on MRP" value={rupees(bill.savings)} />}
              {bill.pointsEarned > 0 && <PaidRow label="Points earned" value={`+${bill.pointsEarned}`} />}
              {bill.seconds !== null && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
                  <Timer size={16} color="#A7F3D0" />
                  <Txt variant="caption" style={{ color: "#D1FAE5" }}>{bill.seconds}s at the till — no item scanning needed</Txt>
                </View>
              )}
            </Animated.View>
          )}
          <Button title="Done" variant="secondary" size="lg" style={{ width: "100%", backgroundColor: "#fff", borderColor: "#fff" }} onPress={() => router.replace("/")} />
          {bill && (
            <Tappable onPress={() => router.replace(`/order/${bill.id}`)} hitSlop={10}>
              <Txt variant="bodyStrong" style={{ color: "#fff", textDecorationLine: "underline" }}>View receipt</Txt>
            </Tappable>
          )}
        </View>
      )}
    </View>
  );
}

function ScanHint() {
  const o = useSharedValue(0.4);
  useEffect(() => {
    o.value = withRepeat(withSequence(withTiming(1, { duration: 900, easing: Easing.inOut(Easing.quad) }), withTiming(0.4, { duration: 900 })), -1);
  }, [o]);
  const a = useAnimatedStyle(() => ({ opacity: o.value }));
  return (
    <Animated.View style={[{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: space.md }, a]}>
      <ScanLine size={16} color="#047857" />
      <Txt variant="caption" style={{ color: "#047857", fontFamily: fonts.bodyBold }}>Ready to scan</Txt>
    </Animated.View>
  );
}

function Stat({ icon, label }: { icon: React.ReactNode; label: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius.pill, paddingHorizontal: 12, height: 36 }}>
      {icon}
      <Txt variant="caption" style={{ fontFamily: fonts.bodyBold }}>{label}</Txt>
    </View>
  );
}

function Countdown({ seconds, total }: { seconds: number; total: number }) {
  const { c } = useTheme();
  const r = 13;
  const len = 2 * Math.PI * r;
  const frac = total > 0 ? seconds / total : 0;
  return (
    <View accessibilityLabel={`Code refreshes in ${seconds} seconds`} style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius.pill, paddingLeft: 4, paddingRight: 12, height: 36 }}>
      <Svg width={30} height={30} viewBox="0 0 30 30">
        <Circle cx={15} cy={15} r={r} stroke={c.border} strokeWidth={3} fill="none" />
        <Circle cx={15} cy={15} r={r} stroke={c.primary} strokeWidth={3} fill="none" strokeDasharray={`${len}`} strokeDashoffset={len * (1 - frac)} strokeLinecap="round" transform="rotate(-90 15 15)" />
      </Svg>
      <Txt variant="caption" style={{ fontFamily: fonts.bodyBold, fontVariant: ["tabular-nums"] }}>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</Txt>
    </View>
  );
}

function PaidRow({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
      <Txt style={{ color: "#D1FAE5" }}>{label}</Txt>
      <Txt variant={big ? "priceLarge" : "price"} style={{ color: "#fff" }}>{value}</Txt>
    </View>
  );
}
