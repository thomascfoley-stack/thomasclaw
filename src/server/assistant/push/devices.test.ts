import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ExpoPush from "~/server/clients/expo-push";

const mocks = vi.hoisted(() => ({
  upsert: vi.fn(),
  findMany: vi.fn(),
  updateMany: vi.fn(),
  sendExpoPush: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    pushDevice: {
      upsert: mocks.upsert,
      findMany: mocks.findMany,
      updateMany: mocks.updateMany,
    },
  },
}));
vi.mock("~/server/clients/expo-push", async (importOriginal) => {
  const actual = await importOriginal<typeof ExpoPush>();
  return { ...actual, sendExpoPush: mocks.sendExpoPush };
});

import {
  notifyInstanceDevices,
  registerPushDevice,
  unregisterPushDevice,
} from "./devices";
import { registerDeviceInput } from "./devices.schema";

const token = "ExponentPushToken[abcdefghijklmnop]";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.upsert.mockResolvedValue({});
  mocks.updateMany.mockResolvedValue({ count: 1 });
});

describe("registerDeviceInput", () => {
  it("accepts only Expo push tokens", () => {
    expect(
      registerDeviceInput.safeParse({ token, platform: "ios" }).success,
    ).toBe(true);
    expect(
      registerDeviceInput.safeParse({
        token: "fcm-raw-token",
        platform: "android",
      }).success,
    ).toBe(false);
    expect(
      registerDeviceInput.safeParse({ token, platform: "web" }).success,
    ).toBe(false);
  });
});

describe("registerPushDevice", () => {
  it("moves a token to whoever registered it last and un-revokes it", async () => {
    await registerPushDevice("inst_2", { token, platform: "ios" });

    const call = mocks.upsert.mock.calls[0]?.[0] as {
      where: { token: string };
      update: { instanceId: string; revokedAt: null };
    };
    expect(call.where).toEqual({ token });
    expect(call.update).toMatchObject({
      instanceId: "inst_2",
      revokedAt: null,
    });
  });
});

describe("unregisterPushDevice", () => {
  it("only revokes the caller's own token", async () => {
    await unregisterPushDevice("inst_1", { token });
    const [call] = mocks.updateMany.mock.calls[0] as [
      { where: Record<string, unknown>; data: { revokedAt: unknown } },
    ];
    expect(call.where).toEqual({
      instanceId: "inst_1",
      token,
      revokedAt: null,
    });
    expect(call.data.revokedAt).toBeInstanceOf(Date);
  });
});

describe("notifyInstanceDevices", () => {
  it("sends nothing without devices", async () => {
    mocks.findMany.mockResolvedValue([]);
    expect(
      await notifyInstanceDevices("inst_1", {
        title: "t",
        body: "b",
        url: "/",
      }),
    ).toEqual({ sent: 0, revoked: 0 });
    expect(mocks.sendExpoPush).not.toHaveBeenCalled();
  });

  it("revokes devices Expo reports as unregistered", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "d1", token },
      { id: "d2", token: "ExponentPushToken[zzzzzzzzzzzzzzzz]" },
    ]);
    mocks.sendExpoPush.mockResolvedValue(["sent", "unregistered"]);

    const result = await notifyInstanceDevices("inst_1", {
      title: "Your daily brief is ready",
      body: "Open your Assistant to read it.",
      url: "/",
    });

    expect(result).toEqual({ sent: 1, revoked: 1 });
    expect(mocks.sendExpoPush).toHaveBeenCalledWith([
      expect.objectContaining({ to: token, data: { url: "/" } }),
      expect.objectContaining({ data: { url: "/" } }),
    ]);
    const [revoke] = mocks.updateMany.mock.calls[0] as [
      { where: Record<string, unknown>; data: { revokedAt: unknown } },
    ];
    expect(revoke.where).toEqual({ id: { in: ["d2"] } });
    expect(revoke.data.revokedAt).toBeInstanceOf(Date);
  });
});
