import { describe, expect, it } from "vitest";
import { settleOnAbort } from "./settle-on-abort";

const never = new Promise<string>(() => undefined);

describe("settleOnAbort", () => {
  it("passes the tool's result through when nothing aborts", async () => {
    const controller = new AbortController();
    await expect(
      settleOnAbort(Promise.resolve("done"), controller.signal),
    ).resolves.toBe("done");
  });

  it("passes the tool's own failure through", async () => {
    const controller = new AbortController();
    await expect(
      settleOnAbort(Promise.reject(new Error("boom")), controller.signal),
    ).rejects.toThrow("boom");
  });

  it("settles as soon as the run is stopped, without waiting on the tool", async () => {
    const controller = new AbortController();
    const settled = settleOnAbort(never, controller.signal);
    controller.abort();
    await expect(settled).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects straight away when the run was already stopped", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(settleOnAbort(never, controller.signal)).rejects.toMatchObject(
      { name: "AbortError" },
    );
  });

  it("is a plain await without a signal", async () => {
    await expect(settleOnAbort("sync value", undefined)).resolves.toBe(
      "sync value",
    );
  });
});
