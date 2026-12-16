import { describe, expect, it, vi } from "vitest";

const hydra = vi.hoisted(() => ({ on: false }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => hydra.on,
}));

import manifest from "./manifest";

describe("the app's shortcuts", () => {
  it("have the Lab only where there is one", () => {
    const names = () => manifest().shortcuts?.map(({ name }) => name);
    expect(names()).toEqual(["Chat", "Context graph", "Settings"]);
    hydra.on = true;
    expect(names()).toEqual(["Chat", "Context graph", "Lab", "Settings"]);
  });
});
