// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  toast: vi.fn(),
  leaveForLogin: vi.fn(),
  utils: {
    trustclaw: {
      getHistory: { invalidate: vi.fn() },
      getConversations: { invalidate: vi.fn() },
      getThreads: { invalidate: vi.fn() },
    },
  },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: { useUtils: () => mocks.utils },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: mocks.toast,
}));

vi.mock("~/lib/leave-page", () => ({
  leaveForLogin: mocks.leaveForLogin,
  isLeaving: () => false,
}));

import { useChatHook } from "./use-chat-hook";

const said = (id: string, role: UIMessage["role"], text: string) =>
  ({ id, role, parts: [{ type: "text", text }] }) satisfies UIMessage;

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("useChatHook", () => {
  it("sends the new message without the rest of the chat", async () => {
    mocks.fetch.mockResolvedValue(
      new Response("This chat is still answering", { status: 409 }),
    );
    vi.stubGlobal("fetch", mocks.fetch);
    const initialMessages = [
      said("1", "user", "an old question"),
      said("2", "assistant", "an old answer"),
    ];
    const { result } = renderHook(() =>
      useChatHook({ initialMessages, streamId: null, conversationId: "chat" }),
    );

    act(() => result.current.sendMessage("a new question"));
    await waitFor(() => expect(result.current.error).toBeDefined());

    const { body } = mocks.fetch.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(body)).toMatchObject({
      conversationId: "chat",
      trigger: "submit-message",
      messages: [{ role: "user", parts: [{ text: "a new question" }] }],
    });
    expect(body).not.toContain("an old");

    // These say whether the run goes on without this page.
    const { getConversations, getThreads } = mocks.utils.trustclaw;
    expect(getConversations.invalidate).toHaveBeenCalled();
    expect(getThreads.invalidate).toHaveBeenCalled();
    act(() => result.current.clearError());
    await waitFor(() => expect(result.current.error).toBeUndefined());
  });

  it("keeps what was typed when the session has ended", async () => {
    // A fresh answer each time: a body can only be read once.
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response("Please log in again.", { status: 401 })),
    );
    sessionStorage.setItem("trustclaw-draft:ended", "typed since");
    const { result } = renderHook(() =>
      useChatHook({
        initialMessages: [],
        streamId: null,
        conversationId: "ended",
      }),
    );
    const draft = () => sessionStorage.getItem("trustclaw-draft:ended");

    act(() => result.current.sendMessage("a long question"));
    await waitFor(() => expect(mocks.leaveForLogin).toHaveBeenCalledTimes(1));
    expect(draft()).toBe("a long question\n\ntyped since");

    await act(() => result.current.steer("and one more"));
    expect(mocks.leaveForLogin).toHaveBeenCalledTimes(2);
    expect(draft()).toContain("and one more");
  });
});
