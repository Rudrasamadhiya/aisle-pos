import { router } from "expo-router";
import { ChevronLeft, MessageSquareText, Phone, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, TextInput, View } from "react-native";
import Animated, { FadeInRight, FadeOutLeft } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Tappable, Txt } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { success, warn } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import type { Customer } from "@/lib/types";
import { fonts, radius, space, useTheme } from "@/theme";

/**
 * Phone + one-time-code sign-in. There is no SMS gateway in this project, so
 * in development the server returns the code and it is shown as a clearly
 * labelled "demo code". A production server would text it instead.
 */
export default function Login() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { signIn, deviceId } = useSession();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<TextInput>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const digits = phone.replace(/\D/g, "");
  const validPhone = /^[6-9]\d{9}$/.test(digits);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ phone: string; devCode?: string }>("/auth/otp", { body: { phone: digits } });
      setDevCode(r.devCode ?? null);
      setStep("code");
      setResendIn(30);
      setTimeout(() => codeRef.current?.focus(), 350);
    } catch (e) {
      warn();
      setError(e instanceof ApiError ? e.message : "Couldn't send the code");
    } finally {
      setBusy(false);
    }
  }

  async function verify(value = code) {
    if (value.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ token: string; customer: Customer }>("/auth/verify", { body: { phone: digits, code: value, deviceId } });
      success();
      await signIn(r.token, r.customer);
      router.back();
    } catch (e) {
      warn();
      setCode("");
      setError(e instanceof ApiError ? e.message : "That code didn't work");
    } finally {
      setBusy(false);
    }
  }

  const inputStyle = { height: 56, borderRadius: radius.md, borderWidth: 1.5, borderColor: error ? c.danger : c.border, backgroundColor: c.surface, paddingHorizontal: space.lg, fontFamily: fonts.display, fontSize: 22, color: c.ink, letterSpacing: 1 } as const;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flex: 1, padding: space.xl, paddingTop: insets.top + space.lg, gap: space.xl }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {step === "code" ? (
            <Tappable onPress={() => { setStep("phone"); setError(null); setCode(""); }} hitSlop={12} accessibilityLabel="Change number" style={{ width: 44, height: 44, justifyContent: "center" }}>
              <ChevronLeft size={26} color={c.ink} />
            </Tappable>
          ) : <View />}
          <Tappable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Close" style={{ width: 44, height: 44, alignItems: "flex-end", justifyContent: "center" }}>
            <X size={24} color={c.ink} />
          </Tappable>
        </View>

        {step === "phone" ? (
          <Animated.View key="phone" entering={FadeInRight.duration(220)} exiting={FadeOutLeft.duration(150)} style={{ gap: space.lg }}>
            <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: c.primarySoft, alignItems: "center", justifyContent: "center" }}>
              <Phone size={26} color={c.primary} />
            </View>
            <Txt variant="display">Sign in</Txt>
            <Txt tone="muted">Enter your mobile number. We’ll send a 6-digit code — no password needed.</Txt>
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <View style={[inputStyle, { justifyContent: "center", paddingHorizontal: space.md }]}>
                <Txt style={{ fontFamily: fonts.display, fontSize: 20 }}>+91</Txt>
              </View>
              <TextInput
                value={phone}
                onChangeText={(t) => setPhone(t.replace(/[^\d ]/g, "").slice(0, 11))}
                placeholder="98765 43210"
                placeholderTextColor={c.inkFaint}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                autoFocus
                accessibilityLabel="Mobile number"
                onSubmitEditing={() => validPhone && void sendCode()}
                style={[inputStyle, { flex: 1 }]}
              />
            </View>
            {error && <Txt variant="caption" tone="danger" accessibilityRole="alert">{error}</Txt>}
            <Button title="Send code" size="lg" disabled={!validPhone} loading={busy} onPress={sendCode} />
            <Txt variant="caption" tone="faint">Demo shopper with order history: 98765 43210</Txt>
          </Animated.View>
        ) : (
          <Animated.View key="code" entering={FadeInRight.duration(220)} style={{ gap: space.lg }}>
            <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: c.primarySoft, alignItems: "center", justifyContent: "center" }}>
              <MessageSquareText size={26} color={c.primary} />
            </View>
            <Txt variant="display">Enter the code</Txt>
            <Txt tone="muted">Sent to +91 {digits.slice(0, 5)} {digits.slice(5)}</Txt>
            {devCode && (
              <Tappable onPress={() => { setCode(devCode); void verify(devCode); }} accessibilityRole="button" accessibilityLabel={`Use demo code ${devCode.split("").join(" ")}`} style={{ backgroundColor: c.infoSoft, borderRadius: radius.md, padding: space.md, gap: 2 }}>
                <Txt variant="caption" tone="info" style={{ fontFamily: fonts.bodyBold }}>Demo code (no SMS in development) — tap to use</Txt>
                <Txt variant="priceLarge" tone="info" style={{ letterSpacing: 6 }}>{devCode}</Txt>
              </Tappable>
            )}
            <TextInput
              ref={codeRef}
              value={code}
              onChangeText={(t) => {
                const v = t.replace(/\D/g, "").slice(0, 6);
                setCode(v);
                if (v.length === 6) void verify(v);
              }}
              placeholder="••••••"
              placeholderTextColor={c.inkFaint}
              keyboardType="number-pad"
              autoComplete="sms-otp"
              textContentType="oneTimeCode"
              accessibilityLabel="Six digit code"
              maxLength={6}
              style={[inputStyle, { textAlign: "center", letterSpacing: 12, fontSize: 26 }]}
            />
            {error && <Txt variant="caption" tone="danger" accessibilityRole="alert">{error}</Txt>}
            <Button title="Verify" size="lg" disabled={code.length !== 6} loading={busy} onPress={() => void verify()} />
            <Tappable onPress={() => resendIn === 0 && void sendCode()} disabled={resendIn > 0} style={{ alignSelf: "center", padding: space.sm }}>
              <Txt variant="caption" tone={resendIn > 0 ? "faint" : "primary"} style={{ fontFamily: fonts.bodyBold }}>{resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}</Txt>
            </Tappable>
          </Animated.View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
