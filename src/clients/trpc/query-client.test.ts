// @vitest-environment jsdom
import { TRPCClientError } from "@trpc/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const leaveForLogin = vi.hoisted(() => vi.fn());
vi.mock("~/lib/leave-page", () => ({ leaveForLogin }));

import { createQueryClient } from "./query-client";

const failure = (code: string) =>
  new TRPCClientError(code, {
    result: { error: { message: code, code: -32600, data: { code } } },
  } as never);

beforeEach(() => {
  leaveForLogin.mockReset();
});

describe("a session that has ended", () => {
  it("leads to the login page on the first refusal, not after the retries", async () => {
    const client = createQueryClient();
    void client
      .fetchQuery({
        queryKey: ["chats"],
        queryFn: () => Promise.reject(failure("UNAUTHORIZED")),
        retry: 3,
        retryDelay: 60_000,
      })
      .catch(() => undefined);
    await vi.waitFor(() => expect(leaveForLogin).toHaveBeenCalled());
    client.clear();
  });

  it("is told apart from any other failure", async () => {
    const client = createQueryClient();
    for (const code of ["FORBIDDEN", "INTERNAL_SERVER_ERROR"]) {
      await expect(
        client.fetchQuery({
          queryKey: [code],
          queryFn: () => Promise.reject(failure(code)),
        }),
      ).rejects.toThrow(code);
    }
    expect(leaveForLogin).not.toHaveBeenCalled();
  });
});
