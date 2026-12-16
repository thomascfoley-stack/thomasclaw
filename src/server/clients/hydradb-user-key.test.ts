import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/env", () => ({ env: {} }));

import { listHydraDatabasesForKey } from "./hydradb-user-key";

const fetchMock = vi.fn();

function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listHydraDatabasesForKey", () => {
  it("lists the databases with the caller's key", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ success: true, data: { databases: ["a", "b"] }, error: null }),
    );
    expect(await listHydraDatabasesForKey("k")).toEqual({
      status: "ok",
      databases: ["a", "b"],
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.hydradb.com/databases");
    expect(init.headers).toEqual({
      Authorization: "Bearer k",
      "API-Version": "2",
    });
  });

  it("reports a refused key", async () => {
    fetchMock.mockResolvedValueOnce(json({ success: false }, 401));
    expect(await listHydraDatabasesForKey("k")).toEqual({ status: "rejected" });
  });

  it("reports success: false and a non-JSON body as refused", async () => {
    fetchMock.mockResolvedValueOnce(json({ success: false, error: "no" }));
    expect(await listHydraDatabasesForKey("k")).toEqual({ status: "rejected" });
    fetchMock.mockResolvedValueOnce(new Response("<html>", { status: 200 }));
    expect(await listHydraDatabasesForKey("k")).toEqual({ status: "rejected" });
  });

  it("reports a network failure as unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    expect(await listHydraDatabasesForKey("k")).toEqual({
      status: "unreachable",
    });
  });

  it("reports a HydraDB that is down or busy as unreachable, not the key as wrong", async () => {
    for (const status of [429, 500, 503]) {
      fetchMock.mockResolvedValueOnce(json({ success: false }, status));
      expect(await listHydraDatabasesForKey("k")).toEqual({
        status: "unreachable",
      });
    }
  });
});
