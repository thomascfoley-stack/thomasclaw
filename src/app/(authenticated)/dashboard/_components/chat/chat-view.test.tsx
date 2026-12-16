// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  refreshHistory: vi.fn(),
  send: { current: (_text: string) => undefined as unknown },
}));
vi.mock("~/env", () => ({ env: {} }));
vi.mock("~/clients/trpc", () => {
  const trustclaw = new Proxy(
    {},
    {
      get: (_target, name) => ({
        invalidate:
          name === "getHistory" ? mocks.refreshHistory : () => undefined,
      }),
    },
  );
  const utils = { trustclaw };
  const query = { useQuery: () => ({ data: undefined }) };
  return {
    trpc: {
      useUtils: () => utils,
      toolkits: { getToolkits: query },
      trustclaw: { getThreads: query, getStatus: query },
    },
  };
});
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: vi.fn(),
}));
vi.mock("~/lib/use-persisted-panel-layout", () => ({
  usePersistedPanelLayout: () => ({ applyStoredLayout: () => undefined }),
}));
vi.mock("~/lib/use-is-mobile", () => ({ useIsMobile: () => false }));
vi.mock("./use-voice-playback", () => ({
  useVoicePlayback: () => ({ stop: () => undefined, unlock: () => undefined }),
}));
vi.mock("./use-voice-conversation", () => ({
  useVoiceConversation: () => ({}),
}));
vi.mock("./threads/use-start-thread", () => ({ useStartThread: () => ({}) }));
vi.mock("./threads/threads-menu", () => ({ ThreadsMenu: () => null }));
vi.mock("./threads/thread-panel", () => ({ ThreadPanel: () => null }));
vi.mock("./threads/message-thread-link", () => ({
  MessageThreadLink: () => null,
}));
vi.mock("../agents/agent-header", () => ({ AgentHeader: () => null }));
vi.mock("../agents/agent-side-panel", () => ({ AgentSidePanel: () => null }));
vi.mock("../terminal/terminal-pane", () => ({ TerminalPane: () => null }));
vi.mock("./chat-greeting", () => ({ ChatGreeting: () => null }));
vi.mock("./chat-input", () => ({
  ChatInput: ({ onSend }: { onSend: (text: string) => void }) => {
    mocks.send.current = onSend;
    return null;
  },
}));
function Said({ message }: { message: UIMessage }) {
  return <p>{message.parts.map((p) => (p.type === "text" ? p.text : ""))}</p>;
}
vi.mock("./user-message", () => ({ UserMessage: Said }));
vi.mock("./assistant-message/assistant-message", () => ({
  AssistantMessage: Said,
}));

import { ChatView } from "./chat-view";

const said = (id: string, role: UIMessage["role"], text: string) =>
  ({ id, role, parts: [{ type: "text", text }] }) satisfies UIMessage;

const view = (
  history: UIMessage[],
  props: {
    backgroundRunActive?: boolean;
    compact?: boolean;
    lastMessageAt?: Date;
  } = {},
) => (
  <ChatView
    initialMessages={history}
    streamId={null}
    conversationId="chat"
    historyPageCount={1}
    fetchOlderMessages={() => undefined}
    hasOlderMessages={false}
    isFetchingOlderMessages={false}
    {...props}
  />
);

// A reply whose connection drops after its first words.
function cutReply() {
  const chunks = [
    { type: "start" },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "The first words" },
  ];
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk)
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
          );
        else controller.error(new TypeError("network error"));
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

const retry = () => screen.queryByRole("button", { name: "Retry" });
const earlier = [
  said("1", "user", "an old question"),
  said("2", "assistant", "an old answer"),
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  Element.prototype.scrollTo = () => undefined;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a chat somebody else writes in", () => {
  it("fetches what was said, once for each time", () => {
    const at = (minute: number) => ({
      lastMessageAt: new Date(Date.UTC(2026, 11, 15, 9, minute)),
    });
    const { rerender } = render(view(earlier));
    rerender(view(earlier, at(0)));
    rerender(view(earlier, at(0)));
    expect(mocks.refreshHistory).not.toHaveBeenCalled();
    rerender(view(earlier, at(5)));
    rerender(view(earlier, at(5)));
    expect(mocks.refreshHistory).toHaveBeenCalledTimes(1);
  });
});

describe("a reply that failed here", () => {
  it("takes the error away when the reply arrives after all", async () => {
    mocks.fetch.mockResolvedValue(cutReply());
    const { rerender } = render(view(earlier));
    act(() => void mocks.send.current("a new question"));
    await waitFor(() => expect(retry()).toBeInTheDocument());

    const asked = [...earlier, said("3", "user", "a new question")];
    rerender(view(asked, { backgroundRunActive: true }));
    expect(retry()).toBeNull();

    rerender(view([...asked, said("4", "assistant", "The whole answer")]));
    await screen.findByText("The whole answer");
    await waitFor(() => expect(retry()).toBeNull());
  });

  it("keeps a message that never got through, with its Retry", async () => {
    mocks.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    const { rerender } = render(view(earlier));
    act(() => void mocks.send.current("a lost question"));
    await waitFor(() => expect(retry()).toBeInTheDocument());

    // The reply to an earlier message turns up.
    rerender(
      view([
        ...earlier,
        said("3", "user", "another question"),
        said("4", "assistant", "its answer"),
      ]),
    );
    await screen.findByText("its answer");
    expect(screen.getByText("a lost question")).toBeInTheDocument();
    expect(retry()).toBeInTheDocument();
  });

  it("fetches what a run in the background wrote in a thread", () => {
    const { rerender } = render(
      view(earlier, { compact: true, backgroundRunActive: true }),
    );
    expect(mocks.refreshHistory).not.toHaveBeenCalled();
    rerender(view(earlier, { compact: true }));
    expect(mocks.refreshHistory).toHaveBeenCalledTimes(1);
  });
});
