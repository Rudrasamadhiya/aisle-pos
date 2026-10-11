import { NunitoSans_400Regular, NunitoSans_600SemiBold, NunitoSans_700Bold } from "@expo-google-fonts/nunito-sans";
import { Rubik_500Medium, Rubik_600SemiBold, Rubik_700Bold } from "@expo-google-fonts/rubik";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider, useSession } from "@/lib/session";
import { useTheme } from "@/theme";

SplashScreen.preventAutoHideAsync();

// Refetch on returning to the app: prices and stock may have changed.
// (On web, TanStack's own page-visibility listener already does this.)
if (Platform.OS !== "web") {
  focusManager.setEventListener((handle) => {
    const sub = AppState.addEventListener("change", (s) => handle(s === "active"));
    return () => sub.remove();
  });
}

function Root() {
  const { c, isDark } = useTheme();
  const { ready } = useSession();
  const [fontsLoaded] = useFonts({ Rubik_500Medium, Rubik_600SemiBold, Rubik_700Bold, NunitoSans_400Regular, NunitoSans_600SemiBold, NunitoSans_700Bold });

  useEffect(() => {
    if (fontsLoaded && ready) void SplashScreen.hideAsync();
  }, [fontsLoaded, ready]);
  if (!fontsLoaded || !ready) return null;

  const base = isDark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, background: c.bg, card: c.surface, text: c.ink, border: c.border, primary: c.primary } }}>
      <StatusBar style={isDark ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.bg }, animation: Platform.OS === "android" ? "fade_from_bottom" : "default" }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="product/[id]" />
        <Stack.Screen name="category/[slug]" />
        <Stack.Screen name="map" />
        <Stack.Screen name="order/[id]" />
        <Stack.Screen name="checkout" options={{ presentation: "fullScreenModal", animation: "slide_from_bottom", gestureEnabled: false }} />
        <Stack.Screen name="login" options={{ presentation: "modal" }} />
        <Stack.Screen name="settings" options={{ presentation: "modal" }} />
      </Stack>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }));
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <SessionProvider>
          <Root />
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
