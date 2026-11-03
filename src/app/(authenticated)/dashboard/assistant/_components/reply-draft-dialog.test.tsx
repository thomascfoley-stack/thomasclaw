// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateReplyDraftOutput } from "~/server/assistant/draft/draft.schema";
import { ReplyDraftDialog } from "./reply-draft-dialog";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  state: {
    isPending: false,
    data: undefined as CreateReplyDraftOutput | undefined,
    reset: vi.fn(),
  },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    assistant: {
      createReplyDraft: {
        useMutation: () => ({ mutateAsync: mocks.mutateAsync, ...mocks.state }),
      },
      send: {
        sendDraft: {
          useMutation: () => ({
            mutateAsync: vi.fn(),
            reset: vi.fn(),
            isPending: false,
            data: undefined,
          }),
        },
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));

const message = {
  id: "abc123",
  from: "sender@example.com",
  subject: "Project check-in",
  url: "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
  verdict: "needs_you" as const,
  reason: null,
  decidedBy: null,
  tainted: true as const,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state.isPending = false;
  mocks.state.data = undefined;
});
afterEach(cleanup);

describe("ReplyDraftDialog", () => {
  it("creates nothing until the user writes a reply and confirms the draft explicitly", async () => {
    render(<ReplyDraftDialog message={message} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(screen.getByText("sender@example.com")).toBeInTheDocument();
    expect(screen.getByLabelText("Subject")).toHaveValue(
      "Re: Project check-in",
    );
    const create = screen.getByRole("button", { name: "Create draft" });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Your reply"), {
      target: { value: "Thanks!" },
    });
    expect(create).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(create).toBeEnabled();
    fireEvent.click(create);
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledWith({
        messageId: "abc123",
        subject: "Re: Project check-in",
        body: "Thanks!",
        confirm: true,
      }),
    );
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("shows the read-back verification and a Gmail link, as text", () => {
    mocks.state.data = {
      outcome: "created",
      draft: {
        id: "draft-1",
        messageId: "feed01",
        threadId: null,
        to: "sender@example.com",
        subject: "<b>Re: hi</b>",
        url: "https://mail.google.com/mail/u/?authuser=me%40example.com#drafts/feed01",
      },
      verification: { status: "verified", notice: null },
      tainted: true,
    };
    const { container } = render(<ReplyDraftDialog message={message} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(
      screen.getByText("Draft created and read back from Gmail."),
    ).toBeInTheDocument();
    expect(screen.getByText(/<b>Re: hi<\/b>/)).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    expect(
      screen.getByRole("link", { name: /Open in Gmail drafts/ }),
    ).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/?authuser=me%40example.com#drafts/feed01",
    );
    expect(
      screen.queryByRole("button", { name: "Create draft" }),
    ).not.toBeInTheDocument();
  });

  it("surfaces mismatch and unknown outcomes without offering a retry button", () => {
    mocks.state.data = {
      outcome: "unknown",
      notice: "Check your Drafts folder.",
      tainted: true,
    };
    render(<ReplyDraftDialog message={message} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(screen.getByText("Outcome unknown")).toBeInTheDocument();
    expect(screen.getByText("Check your Drafts folder.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Create draft/ }),
    ).not.toBeInTheDocument();
  });

  it("offers Send on a created draft only when sends are enabled", () => {
    mocks.state.data = {
      outcome: "created",
      draft: {
        id: "r-5123",
        messageId: "feed01",
        threadId: null,
        to: "sender@example.com",
        subject: "Re: hi",
        url: "https://mail.google.com/mail/u/?authuser=me%40example.com#drafts/feed01",
      },
      verification: { status: "verified", notice: null },
      tainted: true,
    };
    render(<ReplyDraftDialog message={message} />);
    fireEvent.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(
      screen.queryByRole("button", { name: "Send" }),
    ).not.toBeInTheDocument();
    cleanup();

    render(<ReplyDraftDialog message={message} sendsEnabled />);
    fireEvent.click(screen.getByRole("button", { name: "Draft reply" }));
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
  });
});
