import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findInstance: vi.fn(),
  findAttachment: vi.fn(),
}));
vi.mock("~/server/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    composioClawInstance: { findUnique: mocks.findInstance },
    chatAttachment: { findFirst: mocks.findAttachment },
  },
}));

import { GET } from "./route";

const ID = "0b0f7a52-6a52-4c9e-9d7b-0b5f3f0f5a11";
const open = (id = ID) =>
  GET(new Request(`http://localhost/api/attachment/${id}`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  mocks.getSession.mockReset().mockResolvedValue({ user: { id: "user_1" } });
  mocks.findInstance.mockReset().mockResolvedValue({ id: "inst_1" });
  mocks.findAttachment.mockReset().mockResolvedValue({
    name: "my cat.png",
    mimeType: "image/png",
    data: new Uint8Array([1, 2, 3]),
  });
});

describe("GET /api/attachment/[id]", () => {
  it("serves the caller's own picture", async () => {
    const res = await open();

    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toContain("private");
    expect(res.headers.get("content-disposition")).toBe(
      "attachment; filename*=UTF-8''my%20cat.png",
    );
    expect(mocks.findAttachment.mock.calls[0]?.[0]).toMatchObject({
      where: { id: ID, instanceId: "inst_1" },
    });
  });

  it("needs a session", async () => {
    mocks.getSession.mockResolvedValue(null);

    expect((await open()).status).toBe(401);
    expect(mocks.findAttachment).not.toHaveBeenCalled();
  });

  it("finds nothing that isn't the caller's", async () => {
    mocks.findAttachment.mockResolvedValue(null);

    expect((await open()).status).toBe(404);
  });

  it("never serves a type that isn't a picture", async () => {
    mocks.findAttachment.mockResolvedValue({
      name: "page.html",
      mimeType: "text/html",
      data: new Uint8Array(),
    });

    expect((await open()).status).toBe(404);
    expect((await open("../etc")).status).toBe(404);
  });
});
