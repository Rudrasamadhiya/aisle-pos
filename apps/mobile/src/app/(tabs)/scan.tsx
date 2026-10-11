import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import { router, useFocusEffect } from "expo-router";
import { CameraOff, ChevronRight, Flashlight, FlashlightOff, MapPin, ScanBarcode } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, StyleSheet, View } from "react-native";
import Animated, { Easing, SlideInDown, SlideOutDown, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AddControl, DietMark, Price, ProductImage, StockPill } from "@/components/product";
import { TAB_BAR_SPACE } from "@/components/tab-bar";
import { Button, EmptyState, Tappable, Txt } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { added, warn } from "@/lib/haptics";
import { scanProduct } from "@/lib/queries";
import type { ProductCard } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

const WINDOW = 260;

export default function ScanScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [active, setActive] = useState(false);
  const [torch, setTorch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<ProductCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ code: string; at: number } | null>(null);

  // The camera only runs while this tab is on screen — battery and privacy.
  useFocusEffect(
    useCallback(() => {
      setActive(true);
      return () => {
        setActive(false);
        setTorch(false);
      };
    }, []),
  );

  const onScan = useCallback(
    async ({ data, type }: BarcodeScanningResult) => {
      const now = Date.now();
      if (busy) return;
      // The camera reports the same code ~10 times a second; act on it once.
      if (last.current && last.current.code === data && now - last.current.at < 2500) return;
      last.current = { code: data, at: now };

      if (type === "qr" || !/^\d{8,14}$/.test(data)) {
        warn();
        setCard(null);
        setError(data.startsWith("AISLE-CART:") ? "That's a checkout code — show it to the cashier instead." : "That isn't a product barcode. Point at the striped barcode on the pack.");
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const found = await scanProduct(data);
        added();
        setCard(found);
      } catch (e) {
        warn();
        setCard(null);
        setError(e instanceof ApiError ? e.message : "Couldn't look that up.");
      } finally {
        setBusy(false);
      }
    },
    [busy],
  );

  if (!permission) return <View style={{ flex: 1, backgroundColor: "#000" }} />;

  if (!permission.granted) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center", paddingBottom: TAB_BAR_SPACE }}>
        <EmptyState
          icon={<CameraOff size={28} color={c.inkMuted} />}
          title="Scan products with your camera"
          body="Point at any barcode on a shelf to see its live price, stock and nutrition — then add it to your cart in one tap. The camera is only used while this screen is open."
          action={
            permission.canAskAgain ? (
              <Button title="Allow camera" onPress={requestPermission} icon={<ScanBarcode size={18} color={c.onPrimary} />} />
            ) : (
              <Button title="Open settings" variant="secondary" onPress={() => void Linking.openSettings()} />
            )
          }
        />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {active && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e", "qr"] }}
          onBarcodeScanned={onScan}
        />
      )}

      {/* Mask with a clear window */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
        <View style={{ flexDirection: "row", height: WINDOW * 0.62 }}>
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
          <ScanWindow color={c.primary} busy={busy} />
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.55)" }} />
        </View>
        <View style={{ flex: 1.4, backgroundColor: "rgba(0,0,0,0.55)" }} />
      </View>

      <View style={{ position: "absolute", top: insets.top + space.md, left: space.lg, right: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View>
          <Txt variant="title" style={{ color: "#fff" }}>Scan a product</Txt>
          <Txt variant="caption" style={{ color: "rgba(255,255,255,0.75)" }}>Point at the barcode on the pack</Txt>
        </View>
        <Tappable onPress={() => setTorch((t) => !t)} accessibilityLabel={torch ? "Turn torch off" : "Turn torch on"} style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" }}>
          {torch ? <FlashlightOff size={22} color="#fff" /> : <Flashlight size={22} color="#fff" />}
        </Tappable>
      </View>

      {/* Result sheet */}
      <View style={{ position: "absolute", left: space.md, right: space.md, bottom: TAB_BAR_SPACE + insets.bottom - 10 }}>
        {error && (
          <Animated.View entering={SlideInDown.duration(220)} exiting={SlideOutDown.duration(150)} style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg }}>
            <Txt variant="bodyStrong">{error}</Txt>
          </Animated.View>
        )}
        {card && (
          <Animated.View key={card.id} entering={SlideInDown.springify().damping(18)} exiting={SlideOutDown.duration(150)} style={{ backgroundColor: c.surface, borderRadius: radius.xl, padding: space.lg, gap: space.md }}>
            <Tappable onPress={() => router.push(`/product/${card.id}`)} style={{ flexDirection: "row", gap: space.md }} accessibilityRole="button" accessibilityLabel={`${card.name}, view details`}>
              <ProductImage uri={card.imageUrl} size={84} />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={{ flexDirection: "row", gap: 6 }}>
                  <View style={{ paddingTop: 3 }}><DietMark mark={card.dietaryMark} size={13} /></View>
                  <Txt variant="bodyStrong" numberOfLines={2} style={{ flex: 1 }}>{card.name}</Txt>
                  <ChevronRight size={18} color={c.inkFaint} />
                </View>
                <Price price={card.price} mrp={card.mrp} />
                <StockPill stock={card.stock} />
              </View>
            </Tappable>
            {card.location && (
              <View style={{ flexDirection: "row", gap: 8, backgroundColor: c.primarySoft, borderRadius: radius.md, padding: space.md }}>
                <MapPin size={16} color={c.primary} />
                <Txt variant="caption" style={{ flex: 1, color: c.primary, fontFamily: fonts.bodyMedium }}>{card.location.directions}</Txt>
              </View>
            )}
            <AddControl card={card} via="scan" />
          </Animated.View>
        )}
      </View>
    </View>
  );
}

function ScanWindow({ color, busy }: { color: string; busy: boolean }) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.quad) }), -1, true);
  }, [y]);
  const line = useAnimatedStyle(() => ({ transform: [{ translateY: y.value * (WINDOW * 0.62 - 4) }] }));
  const corner = { position: "absolute" as const, width: 28, height: 28, borderColor: color };
  return (
    <View style={{ width: WINDOW, height: WINDOW * 0.62 }}>
      <View style={[corner, { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 16 }]} />
      <View style={[corner, { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 16 }]} />
      <View style={[corner, { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 16 }]} />
      <View style={[corner, { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 16 }]} />
      {busy ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#fff" size="large" /></View>
      ) : (
        <Animated.View style={[{ position: "absolute", left: 12, right: 12, height: 2, backgroundColor: color, shadowColor: color, shadowOpacity: 1, shadowRadius: 8, elevation: 4 }, line]} />
      )}
    </View>
  );
}
