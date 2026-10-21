import "server-only";
import { db } from "~/server/clients/db";
import { sendExpoPush } from "~/server/clients/expo-push";
import type {
  RegisterDeviceInput,
  UnregisterDeviceInput,
} from "./devices.schema";

// A token belongs to whoever registered it last: signing in as someone else
// on the same phone moves it, and the previous account stops receiving.
export async function registerPushDevice(
  instanceId: string,
  input: RegisterDeviceInput,
): Promise<void> {
  const now = new Date();
  await db.pushDevice.upsert({
    where: { token: input.token },
    create: {
      instanceId,
      token: input.token,
      platform: input.platform,
      deviceName: input.deviceName ?? null,
      lastSeenAt: now,
    },
    update: {
      instanceId,
      platform: input.platform,
      deviceName: input.deviceName ?? null,
      lastSeenAt: now,
      revokedAt: null,
    },
  });
}

export async function unregisterPushDevice(
  instanceId: string,
  input: UnregisterDeviceInput,
): Promise<void> {
  await db.pushDevice.updateMany({
    where: { instanceId, token: input.token, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

// Title plus a short summary only (Expo, APNs and FCM see the payload).
// Devices Expo reports as no longer registered are revoked.
export async function notifyInstanceDevices(
  instanceId: string,
  notification: { title: string; body: string; url: string },
): Promise<{ sent: number; revoked: number }> {
  const devices = await db.pushDevice.findMany({
    where: { instanceId, revokedAt: null },
    select: { id: true, token: true },
  });
  if (devices.length === 0) return { sent: 0, revoked: 0 };
  const outcomes = await sendExpoPush(
    devices.map((d) => ({
      to: d.token,
      title: notification.title,
      body: notification.body,
      data: { url: notification.url },
    })),
  );
  const unregistered = devices.filter(
    (_, index) => outcomes[index] === "unregistered",
  );
  if (unregistered.length > 0) {
    await db.pushDevice.updateMany({
      where: { id: { in: unregistered.map((d) => d.id) } },
      data: { revokedAt: new Date() },
    });
  }
  return {
    sent: outcomes.filter((o) => o === "sent").length,
    revoked: unregistered.length,
  };
}
