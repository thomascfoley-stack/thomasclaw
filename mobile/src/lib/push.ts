import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

export const ANDROID_CHANNEL_ID = "default";

export type PushRegistration =
  | {
      kind: "ok";
      token: string;
      platform: "ios" | "android";
      deviceName: string | null;
    }
  | { kind: "unavailable"; message: string };

function easProjectId(): string | null {
  const fromEas = Constants.easConfig?.projectId;
  if (fromEas) return fromEas;
  const extra: Record<string, unknown> | undefined =
    Constants.expoConfig?.extra;
  const eas = extra?.eas;
  if (typeof eas === "object" && eas !== null && "projectId" in eas) {
    const id = (eas as { projectId: unknown }).projectId;
    return typeof id === "string" && id ? id : null;
  }
  return null;
}

// Foreground notifications show as a banner; the brief is worth seeing even
// with the app open.
export function installNotificationHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

// Call from a user gesture: it asks for permission when needed.
export async function registerForPush(): Promise<PushRegistration> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return {
      kind: "unavailable",
      message: "Push works on iOS and Android only.",
    };
  }
  if (!Device.isDevice) {
    return {
      kind: "unavailable",
      message: "Push needs a physical device, not a simulator.",
    };
  }
  const projectId = easProjectId();
  if (!projectId) {
    return {
      kind: "unavailable",
      message: "Push needs an EAS project id — run eas init.",
    };
  }
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: "Assistant",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const current = await Notifications.getPermissionsAsync();
  const status = current.granted
    ? current.status
    : (await Notifications.requestPermissionsAsync()).status;
  if (status !== Notifications.PermissionStatus.GRANTED) {
    return {
      kind: "unavailable",
      message: "Notifications are off for ThomasClaw in system settings.",
    };
  }
  const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
  return {
    kind: "ok",
    token: data,
    platform: Platform.OS,
    // The server caps device names at 80 characters.
    deviceName: Device.deviceName?.trim().slice(0, 80) || null,
  };
}
