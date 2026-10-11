import { router } from "expo-router";
import { CheckCircle2, Server, WifiOff, X } from "lucide-react-native";
import { useState } from "react";
import { ActivityIndicator, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Card, Tappable, Txt } from "@/components/ui";
import { api, discoveredBaseUrl } from "@/lib/api";
import { useSession } from "@/lib/session";
import { fonts, radius, space, useTheme } from "@/theme";

/**
 * The server address is discovered automatically from the Expo dev server.
 * This screen exists for the cases where that guess is wrong (a different
 * PC runs the API, or a deployed server).
 */
export default function SettingsScreen() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { baseUrl, setBaseUrl } = useSession();
  const [value, setValue] = useState(baseUrl);
  const [state, setState] = useState<{ kind: "idle" | "checking" | "ok" | "fail"; message?: string }>({ kind: "idle" });

  async function test() {
    setState({ kind: "checking" });
    try {
      const r = await api<{ store: { name: string } }>("/store", { timeoutMs: 6000 });
      setState({ kind: "ok", message: `Connected to ${r.store.name}` });
    } catch (e) {
      setState({ kind: "fail", message: (e as Error).message });
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, padding: space.xl, paddingTop: insets.top + space.lg, gap: space.lg }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Txt variant="title">Settings</Txt>
        <Tappable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Close"><X size={24} color={c.ink} /></Tappable>
      </View>

      <Card style={{ gap: space.md }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Server size={18} color={c.primary} />
          <Txt variant="heading">Store server</Txt>
        </View>
        <Txt variant="caption" tone="muted">Normally found automatically. Detected: {discoveredBaseUrl()}</Txt>
        <TextInput
          value={value}
          onChangeText={setValue}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Server address"
          style={{ height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, paddingHorizontal: space.md, fontFamily: fonts.body, fontSize: 15, color: c.ink }}
        />
        <View style={{ flexDirection: "row", gap: space.sm }}>
          <Button title="Save" style={{ flex: 1 }} onPress={async () => { await setBaseUrl(value); await test(); }} />
          <Button title="Reset" variant="secondary" style={{ flex: 1 }} onPress={async () => { await setBaseUrl(null); setValue(discoveredBaseUrl()); await test(); }} />
        </View>
        <Button title="Test connection" variant="ghost" onPress={test} />
        {state.kind === "checking" && <ActivityIndicator color={c.primary} />}
        {state.kind === "ok" && (
          <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><CheckCircle2 size={18} color={c.primary} /><Txt variant="caption" tone="primary" style={{ flex: 1 }}>{state.message}</Txt></View>
        )}
        {state.kind === "fail" && (
          <View style={{ flexDirection: "row", gap: 8 }}><WifiOff size={18} color={c.danger} /><Txt variant="caption" tone="danger" style={{ flex: 1 }}>{state.message}</Txt></View>
        )}
      </Card>
      <Txt variant="caption" tone="faint">The phone and the computer running the store server must be on the same Wi-Fi network.</Txt>
    </View>
  );
}
