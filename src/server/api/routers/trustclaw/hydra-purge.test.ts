import { beforeEach, describe, expect, it, vi } from "vitest";

const hydra = vi.hoisted(() => ({
  configured: true,
  deleteCollection: vi.fn<(collection: string) => Promise<boolean>>(),
}));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.configured,
  hydraCollectionFor: (id: string) => `col_${id}`,
  hydraSkillCollectionFor: (id: string) => `col_${id}_skills`,
  hydraDeleteCollection: hydra.deleteCollection,
}));

import { purgeInstanceFromHydra } from "./hydra-purge";

beforeEach(() => {
  hydra.configured = true;
  hydra.deleteCollection.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("purgeInstanceFromHydra", () => {
  it("deletes the instance's memory/knowledge and skill collections outright", async () => {
    hydra.deleteCollection.mockResolvedValue(true);
    await purgeInstanceFromHydra("i1");
    expect(hydra.deleteCollection.mock.calls.map((c) => c[0])).toEqual([
      "col_i1",
      "col_i1_skills",
    ]);
  });

  it("still deletes the skill collection when the first delete fails, and never throws", async () => {
    hydra.deleteCollection
      .mockRejectedValueOnce(new Error("hydra down"))
      .mockResolvedValueOnce(true);
    await expect(purgeInstanceFromHydra("i1")).resolves.toBeUndefined();
    expect(hydra.deleteCollection).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalled();
  });

  it("does nothing without HydraDB", async () => {
    hydra.configured = false;
    await purgeInstanceFromHydra("i1");
    expect(hydra.deleteCollection).not.toHaveBeenCalled();
  });
});
