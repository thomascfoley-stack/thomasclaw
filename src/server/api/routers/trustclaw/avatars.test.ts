import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RIG } from "~/lib/live-avatar/rig";

const mocks = vi.hoisted(() => ({
  instanceFindUnique: vi.fn(),
  avatarFindMany: vi.fn(),
  avatarFindFirst: vi.fn(),
  avatarCount: vi.fn(),
  avatarCreate: vi.fn(),
  avatarUpdateMany: vi.fn(),
  avatarDeleteMany: vi.fn(),
  conversationUpdateMany: vi.fn(),
}));

vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/server/auth", () => ({ auth: {} }));
vi.mock("~/server/radar/access", () => ({ isRadarUser: () => false }));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.instanceFindUnique },
    customAvatar: {
      findMany: mocks.avatarFindMany,
      findFirst: mocks.avatarFindFirst,
      count: mocks.avatarCount,
      create: mocks.avatarCreate,
      updateMany: mocks.avatarUpdateMany,
      deleteMany: mocks.avatarDeleteMany,
    },
    conversation: { updateMany: mocks.conversationUpdateMany },
  },
}));

import { createCallerFactory, router } from "~/server/api/trpc";
import type { createTRPCContext } from "~/server/api/trpc";
import { MAX_AVATARS } from "./avatar-image";
import { deleteAvatar } from "./deleteAvatar";
import { getAvatars } from "./getAvatars";
import { saveAvatar } from "./saveAvatar";

type Session = NonNullable<
  Awaited<ReturnType<typeof createTRPCContext>>["session"]
>;

const createCaller = createCallerFactory(
  router({ deleteAvatar, getAvatars, saveAvatar }),
);
const caller = createCaller({
  headers: new Headers(),
  session: { user: { id: "user_1" } } as Session,
});

const ID = "3f0c1a52-9d1e-4a6b-8c77-0f1b2a3c4d5e";
const PNG = `data:image/png;base64,${Buffer.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  ...Array.from({ length: 60 }, () => 0),
]).toString("base64")}`;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.instanceFindUnique.mockResolvedValue({
    id: "inst_1",
  });
  mocks.avatarCount.mockResolvedValue(0);
  mocks.avatarCreate.mockResolvedValue({ id: ID });
  mocks.avatarUpdateMany.mockResolvedValue({ count: 1 });
  mocks.avatarDeleteMany.mockResolvedValue({ count: 1 });
  mocks.conversationUpdateMany.mockResolvedValue({ count: 2 });
});

describe("getAvatars", () => {
  it("lists the user's own avatars, and mends a rig that no longer fits", async () => {
    mocks.avatarFindMany.mockResolvedValue([
      { id: ID, name: "Rex", rig: { ...DEFAULT_RIG, energy: 1.5 } },
      { id: "other", name: "Old", rig: { nonsense: true } },
    ]);
    const avatars = await caller.getAvatars();
    expect(mocks.avatarFindMany.mock.calls[0]?.[0]).toMatchObject({
      where: { instanceId: "inst_1" },
    });
    expect(avatars[0]).toMatchObject({ id: ID, name: "Rex" });
    expect(avatars[0]?.rig.energy).toBe(1.5);
    expect(avatars[1]?.rig).toEqual(DEFAULT_RIG);
  });
});

describe("saveAvatar", () => {
  it("stores a new avatar's picture and rig under the user's instance", async () => {
    const result = await caller.saveAvatar({
      name: "  Rex ",
      image: PNG,
      rig: DEFAULT_RIG,
    });
    expect(result).toEqual({ id: ID });
    const { data } = mocks.avatarCreate.mock.calls[0]?.[0] as {
      data: {
        instanceId: string;
        name: string;
        mimeType: string;
        data: Uint8Array;
      };
    };
    expect(data).toMatchObject({
      instanceId: "inst_1",
      name: "Rex",
      mimeType: "image/png",
    });
    expect(data.data).toHaveLength(64);
  });

  it("refuses a new avatar with no usable picture, or past the limit", async () => {
    await expect(
      caller.saveAvatar({ name: "Rex", rig: DEFAULT_RIG }),
    ).rejects.toThrow(/can't be used/);
    await expect(
      caller.saveAvatar({
        name: "Rex",
        image: "data:image/svg+xml;base64,PHN2Zz4=",
        rig: DEFAULT_RIG,
      }),
    ).rejects.toThrow(/can't be used/);
    mocks.avatarCount.mockResolvedValue(MAX_AVATARS);
    await expect(
      caller.saveAvatar({ name: "Rex", image: PNG, rig: DEFAULT_RIG }),
    ).rejects.toThrow(/Delete one/);
    expect(mocks.avatarCreate).not.toHaveBeenCalled();
  });

  it("changes only the name and rig of an existing avatar, and only the user's own", async () => {
    await caller.saveAvatar({
      id: ID,
      name: "Rexy",
      image: PNG,
      rig: DEFAULT_RIG,
    });
    expect(mocks.avatarUpdateMany).toHaveBeenCalledWith({
      where: { id: ID, instanceId: "inst_1" },
      data: { name: "Rexy", rig: DEFAULT_RIG },
    });
    expect(mocks.avatarCreate).not.toHaveBeenCalled();

    mocks.avatarUpdateMany.mockResolvedValue({ count: 0 });
    await expect(
      caller.saveAvatar({ id: ID, name: "Rexy", rig: DEFAULT_RIG }),
    ).rejects.toThrow(/not found/);
  });
});

describe("deleteAvatar", () => {
  it("fits a saved avatar by itself, unless the user has saved it since", async () => {
    const fitting = {
      id: ID,
      name: "Rex",
      rig: DEFAULT_RIG,
      unlessFitted: true,
    };
    mocks.avatarUpdateMany.mockResolvedValue({ count: 1 });
    mocks.avatarFindFirst.mockResolvedValue({ rig: DEFAULT_RIG });
    await expect(caller.saveAvatar(fitting)).resolves.toEqual({ id: ID });
    expect(mocks.avatarUpdateMany).toHaveBeenCalledTimes(1);

    mocks.avatarFindFirst.mockResolvedValue({
      rig: { ...DEFAULT_RIG, fitted: true },
    });
    await expect(caller.saveAvatar(fitting)).resolves.toEqual({ id: ID });
    expect(mocks.avatarUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("deletes the user's avatar and gives agents that wore it the default look", async () => {
    await expect(caller.deleteAvatar({ id: ID })).resolves.toEqual({
      agentsReset: 2,
    });
    expect(mocks.avatarDeleteMany).toHaveBeenCalledWith({
      where: { id: ID, instanceId: "inst_1" },
    });
    expect(mocks.conversationUpdateMany).toHaveBeenCalledWith({
      where: { instanceId: "inst_1", agentShape: `custom:${ID}` },
      data: { agentShape: "face:pip" },
    });
  });

  it("touches no agent when the avatar isn't the user's", async () => {
    mocks.avatarDeleteMany.mockResolvedValue({ count: 0 });
    await expect(caller.deleteAvatar({ id: ID })).rejects.toThrow(/not found/);
    expect(mocks.conversationUpdateMany).not.toHaveBeenCalled();
  });
});
