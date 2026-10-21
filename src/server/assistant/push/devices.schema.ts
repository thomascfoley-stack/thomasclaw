import { z } from "zod";
import { EXPO_PUSH_TOKEN_PATTERN } from "~/server/clients/expo-push";

export const registerDeviceInput = z.object({
  token: z.string().regex(EXPO_PUSH_TOKEN_PATTERN, "Not an Expo push token"),
  platform: z.enum(["ios", "android"]),
  deviceName: z.string().trim().max(80).optional(),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceInput>;

export const unregisterDeviceInput = z.object({
  token: z.string().regex(EXPO_PUSH_TOKEN_PATTERN, "Not an Expo push token"),
});
export type UnregisterDeviceInput = z.infer<typeof unregisterDeviceInput>;
