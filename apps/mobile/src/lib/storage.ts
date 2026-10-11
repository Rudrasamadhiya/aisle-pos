/**
 * Key-value storage. On phones this is the OS keychain/keystore (expo-secure-store),
 * which is where a sign-in token belongs. The web build has no keychain, so
 * it falls back to localStorage.
 */
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

const web = Platform.OS === "web";

export const storage = {
  async get(key: string): Promise<string | null> {
    if (web) {
      try {
        return globalThis.localStorage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    }
    return SecureStore.getItemAsync(key);
  },
  async set(key: string, value: string): Promise<void> {
    if (web) {
      try {
        globalThis.localStorage?.setItem(key, value);
      } catch {
        /* private mode: ignore */
      }
      return;
    }
    await SecureStore.setItemAsync(key, value);
  },
  async remove(key: string): Promise<void> {
    if (web) {
      try {
        globalThis.localStorage?.removeItem(key);
      } catch {
        /* ignore */
      }
      return;
    }
    await SecureStore.deleteItemAsync(key);
  },
};
