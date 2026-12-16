// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatStatus } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ModelPicker / VoicePicker mount tRPC query hooks (they need a provider and a
// network); the composer behavior under test does not depend on them.
vi.mock("./model-picker", () => ({ ModelPicker: () => null }));
vi.mock("./voice-picker", () => ({ VoicePicker: () => null }));
vi.mock("./ultra-agent-toggle", () => ({ UltraAgentToggle: () => null }));
vi.mock("./ultra-agent-note", () => ({ UltraAgentNote: () => null }));
vi.mock("../personality-control", () => ({ PersonalityControl: () => null }));
vi.mock("../memory-bucket-control", () => ({
  MemoryBucketControl: () => null,
}));
// toast-notifications pulls in the tRPC error helpers - stub the whole module.
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
  showTrpcErrorToast: vi.fn(),
  trpcToastOnError: vi.fn(),
}));

import { showErrorToast } from "~/components/core/toast-notifications";
import { ChatInput } from "./chat-input";

let conversationCounter = 0;

function makeProps(overrides: Partial<Parameters<typeof ChatInput>[0]> = {}) {
  return {
    onSend: vi.fn(),
    onStop: vi.fn(),
    status: "ready" as ChatStatus,
    // Distinct per test: drafts persist to sessionStorage keyed by this id.
    conversationId: `conv-${conversationCounter++}`,
    voiceEnabled: false,
    voiceSpeaking: false,
    onToggleVoice: vi.fn(),
    conversationSupported: false,
    conversationActive: false,
    conversationPhase: "off" as const,
    conversationMuted: false,
    onStartConversation: vi.fn(),
    onStopConversation: vi.fn(),
    onToggleMute: vi.fn(),
    ...overrides,
  };
}

function getComposer(): HTMLTextAreaElement {
  return screen.getByRole<HTMLTextAreaElement>("textbox");
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("ChatInput", () => {
  it("renders the composer with send disabled while empty", () => {
    render(<ChatInput {...makeProps()} />);
    expect(getComposer()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  it("sends trimmed text on Enter and clears the composer", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    render(<ChatInput {...props} />);

    const composer = getComposer();
    await user.type(composer, "  hello claw  ");
    await user.type(composer, "{Enter}");

    expect(props.onSend).toHaveBeenCalledTimes(1);
    expect(props.onSend).toHaveBeenCalledWith("hello claw", []);
    expect(composer).toHaveValue("");
  });

  it("sends via the send button too", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    render(<ChatInput {...props} />);

    await user.type(getComposer(), "button send");
    await user.click(screen.getByRole("button", { name: "Send message" }));

    expect(props.onSend).toHaveBeenCalledWith("button send", []);
  });

  it("does not send on Shift+Enter (newline instead)", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    render(<ChatInput {...props} />);

    const composer = getComposer();
    await user.type(composer, "line one{Shift>}{Enter}{/Shift}line two");

    expect(props.onSend).not.toHaveBeenCalled();
    expect(composer).toHaveValue("line one\nline two");
  });

  it("does not send Enter during IME composition (keyCode 229)", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    render(<ChatInput {...props} />);

    const composer = getComposer();
    await user.type(composer, "nihao");
    // Browsers that fire the key event before compositionend report keyCode 229.
    fireEvent.keyDown(composer, { key: "Enter", keyCode: 229 });

    expect(props.onSend).not.toHaveBeenCalled();
    expect(composer).toHaveValue("nihao");
  });

  it("does not send Enter while a composition session is active (isComposing)", async () => {
    const user = userEvent.setup();
    const props = makeProps();
    render(<ChatInput {...props} />);

    const composer = getComposer();
    await user.type(composer, "kanji");
    fireEvent.keyDown(composer, { key: "Enter", isComposing: true });

    expect(props.onSend).not.toHaveBeenCalled();
  });

  describe("while streaming", () => {
    it("shows the stop button instead of send and wires it to onStop", async () => {
      const user = userEvent.setup();
      const props = makeProps({ status: "streaming" as ChatStatus });
      render(<ChatInput {...props} />);

      expect(
        screen.queryByRole("button", { name: "Send message" }),
      ).not.toBeInTheDocument();
      const stop = screen.getByRole("button", { name: "Stop response" });
      await user.click(stop);
      expect(props.onStop).toHaveBeenCalledTimes(1);
    });

    it("queues a message typed during a run and sends it when the run ends", async () => {
      const user = userEvent.setup();
      const props = makeProps({ status: "streaming" as ChatStatus });
      const { rerender } = render(<ChatInput {...props} />);

      const composer = getComposer();
      await user.type(composer, "queued question");
      await user.type(composer, "{Enter}");

      expect(props.onSend).not.toHaveBeenCalled();
      expect(composer).toHaveValue("");
      expect(screen.getByText("queued question")).toBeInTheDocument();

      rerender(<ChatInput {...props} status={"ready" as ChatStatus} />);
      expect(props.onSend).toHaveBeenCalledTimes(1);
      expect(props.onSend).toHaveBeenCalledWith("queued question", []);
    });

    it("adds a message to the running task instead of holding it", async () => {
      const user = userEvent.setup();
      const onSteer = vi.fn().mockResolvedValue(true);
      const props = makeProps({ status: "streaming" as ChatStatus, onSteer });
      render(<ChatInput {...props} />);

      const composer = getComposer();
      await user.type(composer, "also cc Dana");
      await user.type(composer, "{Enter}");

      expect(onSteer).toHaveBeenCalledWith("also cc Dana");
      expect(composer).toHaveValue("");
      expect(screen.queryByText("Queued")).not.toBeInTheDocument();
      expect(props.onSend).not.toHaveBeenCalled();
    });

    it("holds the message when the run couldn't take it", async () => {
      const user = userEvent.setup();
      const onSteer = vi.fn().mockResolvedValue(false);
      const props = makeProps({ status: "streaming" as ChatStatus, onSteer });
      render(<ChatInput {...props} />);

      const composer = getComposer();
      await user.type(composer, "one more thing");
      await user.type(composer, "{Enter}");

      expect(await screen.findByText("Queued")).toBeInTheDocument();
      expect(screen.getByText("one more thing")).toBeInTheDocument();
    });

    it("stops the run on Escape", async () => {
      const user = userEvent.setup();
      const props = makeProps({ status: "streaming" as ChatStatus });
      render(<ChatInput {...props} />);

      await user.type(getComposer(), "{Escape}");
      expect(props.onStop).toHaveBeenCalledTimes(1);
    });

    it("treats submitted status and background runs as streaming too", () => {
      const { unmount } = render(
        <ChatInput {...makeProps({ status: "submitted" as ChatStatus })} />,
      );
      expect(
        screen.getByRole("button", { name: "Stop response" }),
      ).toBeInTheDocument();
      unmount();

      render(<ChatInput {...makeProps({ backgroundBusy: true })} />);
      expect(
        screen.getByRole("button", { name: "Stop response" }),
      ).toBeInTheDocument();
    });
  });

  describe("shortcuts", () => {
    it("fills the composer from a slash shortcut instead of sending", async () => {
      const user = userEvent.setup();
      const props = makeProps();
      render(<ChatInput {...props} />);

      const composer = getComposer();
      await user.type(composer, "/rem");
      expect(
        screen.getByRole("option", { name: /remember/ }),
      ).toBeInTheDocument();
      await user.type(composer, "{Enter}");

      expect(props.onSend).not.toHaveBeenCalled();
      expect(composer).toHaveValue("Remember this: ");
    });
  });

  describe("message-too-long state", () => {
    it("blocks sending and shows the length warning", () => {
      const props = makeProps();
      render(<ChatInput {...props} />);

      const composer = getComposer();
      // 32,000 is the cap; one char over trips the guard. fireEvent.change
      // because typing 32k chars through userEvent takes minutes.
      fireEvent.change(composer, { target: { value: "x".repeat(32_001) } });

      expect(screen.getByText(/Message is too long/)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeDisabled();

      fireEvent.keyDown(composer, { key: "Enter" });
      expect(props.onSend).not.toHaveBeenCalled();
    });

    it("allows exactly the cap", () => {
      const props = makeProps();
      render(<ChatInput {...props} />);

      fireEvent.change(getComposer(), {
        target: { value: "x".repeat(32_000) },
      });

      expect(screen.queryByText(/Message is too long/)).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Send message" }),
      ).toBeEnabled();
    });
  });

  describe("attachments", () => {
    const MB = 1024 * 1024;
    const file = (name: string, bytes = 10) =>
      new File([new Uint8Array(bytes)], name, { type: "text/plain" });

    function attach(files: File[]) {
      const { container } = render(<ChatInput {...makeProps()} />);
      fireEvent.change(container.querySelector('input[type="file"]')!, {
        target: { files },
      });
    }

    beforeEach(() => {
      vi.mocked(showErrorToast).mockClear();
    });

    it("takes a file close to the 3MB it promises", async () => {
      attach([file("big.txt", 2.9 * MB)]);
      expect(await screen.findByText("big.txt")).toBeInTheDocument();
      expect(showErrorToast).not.toHaveBeenCalled();
    });

    it("counts all files together", async () => {
      attach([file("one.txt", 2 * MB), file("two.txt", 1.5 * MB)]);
      expect(await screen.findByText("one.txt")).toBeInTheDocument();
      expect(screen.queryByText("two.txt")).toBeNull();
      expect(showErrorToast).toHaveBeenCalledTimes(1);
    });

    it("says how many files didn't fit", async () => {
      attach(Array.from({ length: 10 }, (_, i) => file(`${i}.txt`)));
      expect(await screen.findByText("7.txt")).toBeInTheDocument();
      expect(screen.queryByText("8.txt")).toBeNull();
      expect(showErrorToast).toHaveBeenCalledWith(
        "You can attach up to 8 files. The last 2 were left out.",
      );
    });
  });

  describe("draft persistence", () => {
    it("restores the sessionStorage draft for the same conversation", async () => {
      const user = userEvent.setup();
      const props = makeProps();
      const { unmount } = render(<ChatInput {...props} />);

      await user.type(getComposer(), "work in progress");
      unmount();

      render(
        <ChatInput {...makeProps({ conversationId: props.conversationId })} />,
      );
      expect(getComposer()).toHaveValue("work in progress");
    });

    it("keeps drafts isolated per conversation", async () => {
      const user = userEvent.setup();
      const { unmount } = render(<ChatInput {...makeProps()} />);
      await user.type(getComposer(), "for conversation A");
      unmount();

      render(<ChatInput {...makeProps()} />);
      expect(getComposer()).toHaveValue("");
    });

    it("clears the stored draft after sending", async () => {
      const user = userEvent.setup();
      const props = makeProps();
      render(<ChatInput {...props} />);

      const composer = getComposer();
      await user.type(composer, "send me");
      expect(
        sessionStorage.getItem(`trustclaw-draft:${props.conversationId}`),
      ).toBe("send me");

      await user.type(composer, "{Enter}");
      expect(
        sessionStorage.getItem(`trustclaw-draft:${props.conversationId}`),
      ).toBeNull();
    });

    it("keeps a message that is still held, should the page go away", async () => {
      const user = userEvent.setup();
      const props = makeProps({ status: "streaming" });
      const { unmount } = render(<ChatInput {...props} />);
      await user.type(getComposer(), "held question{Enter}");
      expect(screen.getByText("Queued")).toBeInTheDocument();
      unmount();

      render(<ChatInput {...props} />);
      expect(getComposer()).toHaveValue("held question");
    });
  });
});
