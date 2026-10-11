import * as Haptics from "expo-haptics";
import { Platform } from "react-native";

/** Haptics are confirmation, never decoration — and must never throw (or run on web). */
const safe = (fn: () => Promise<void>) => () => {
  if (Platform.OS === "web") return;
  try {
    void fn().catch(() => undefined);
  } catch {
    /* device without a haptic engine */
  }
};

export const tap = safe(() => Haptics.selectionAsync());
export const added = safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
export const success = safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
export const warn = safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error));
