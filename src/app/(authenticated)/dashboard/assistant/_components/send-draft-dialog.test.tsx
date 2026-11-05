// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { SendDraftDialog } from "./send-draft-dialog";

type View = RouterOutputs["assistant"]["send"]["getView"];
type Result = RouterOutputs["assistant"]["send"]["sendDraft"];

const mocks = vi.hoisted(() => ({
  mobile: false,
  mutateAsync: vi.fn(),
  reset: vi.fn(),
  setData: vi.fn(),
  invalidate: vi.fn(),
  refetch: vi.fn(),
  query: {
    isLoading: false,
    isFetching: false,
    error: null as { message: string } | null,
    data: undefined as View | undefined,
  },
  mutation: {
    isPending: false,
    data: undefined as Result | undefined,
  },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      assistant: {
        send: {
          getView: { setData: mocks.setData, invalidate: mocks.invalidate },
        },
      },
    }),
    assistant: {
      send: {
        getView: {
          useQuery: () => ({ ...mocks.query, refetch: mocks.refetch }),
        },
        sendDraft: {
          useMutation: () => ({
            mutateAsync: mocks.mutateAsync,
            reset: mocks.reset,
            ...mocks.mutation,
          }),
        },
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));
vi.mock("~/lib/use-is-mobile", () => ({ useIsMobile: () => mocks.mobile }));

const hash = "a".repeat(64);
const ready: View = {
  state: "ready",
  preview: {
    draftId: "r-123",
    from: "me@example.com",
    to: "Sender <sender@example.com>",
    cc: "",
    bcc: "hidden@example.com",
    subject: "Re: <b>hi</b>",
    body: "Thanks,\nworks for me.",
    formattedCopy: false,
    blocked: null,
    draftUrl: "https://mail.google.com/mail/u/0/#drafts/feed01",
    tainted: true,
  },
  previewHash: hash,
  lastFailure: null,
};

function open() {
  render(<SendDraftDialog draftId="r-123" />);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mobile = false;
  mocks.query.isLoading = false;
  mocks.query.isFetching = false;
  mocks.query.error = null;
  mocks.query.data = ready;
  mocks.mutation.isPending = false;
  mocks.mutation.data = undefined;
});
afterEach(cleanup);

describe("SendDraftDialog", () => {
  it("shows exactly what goes out, as text, and sends once with the preview's hash", async () => {
    const { container } = render(<SendDraftDialog draftId="r-123" />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Sender <sender@example.com>");
    expect(dialog).toHaveTextContent("hidden@example.com");
    expect(dialog).toHaveTextContent("Re: <b>hi</b>");
    expect(dialog).not.toHaveTextContent("Cc");
    expect(screen.getByText(/works for me\./)).toBeInTheDocument();
    expect(container.ownerDocument.querySelector("b")).toBeNull();
    expect(mocks.mutateAsync).not.toHaveBeenCalled();

    const sendButtons = screen.getAllByRole("button", { name: "Send" });
    fireEvent.click(sendButtons[sendButtons.length - 1]!);
    await waitFor(() =>
      expect(mocks.mutateAsync).toHaveBeenCalledExactlyOnceWith({
        draftId: "r-123",
        previewHash: hash,
        confirm: true,
      }),
    );
  });

  it("disables Send for a draft the preview can't show", () => {
    mocks.query.data = {
      ...ready,
      preview: {
        ...ready.preview,
        blocked: {
          reason: "attachments",
          notice: "This draft has attachments.",
        },
      },
    };
    open();
    expect(screen.getByText("This draft has attachments.")).toBeInTheDocument();
    const sendButtons = screen.getAllByRole("button", { name: "Send" });
    expect(sendButtons[sendButtons.length - 1]).toBeDisabled();
  });

  it("locks the dialog while sending", () => {
    mocks.mutation.isPending = true;
    open();
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("shows sent with a Gmail link, and unknown as 'check Gmail Sent' with no way to resend", () => {
    mocks.mutation.data = {
      outcome: "sent",
      sentAt: "2026-11-03T18:00:00.000Z",
      url: "https://mail.google.com/mail/u/?authuser=me%40example.com#sent/beef02",
      alreadySent: false,
    };
    open();
    expect(screen.getByText(/Sent from your Gmail/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Open in Gmail Sent/ }),
    ).toHaveAttribute(
      "href",
      "https://mail.google.com/mail/u/?authuser=me%40example.com#sent/beef02",
    );
    cleanup();

    mocks.mutation.data = {
      outcome: "unknown",
      notice: "Gmail did not confirm.",
      url: "https://mail.google.com/mail/u/0/#sent",
    };
    open();
    expect(screen.getByText("Check Gmail Sent")).toBeInTheDocument();
    expect(screen.getByText("Gmail did not confirm.")).toBeInTheDocument();
    expect(
      within(screen.getByRole("dialog")).queryAllByRole("button", {
        name: /^(Send|Try again)$/,
      }),
    ).toHaveLength(0);
  });

  it("offers a retry after a provable failure and shows a changed draft's notice", () => {
    mocks.mutation.data = { outcome: "failed", notice: "Gmail refused it." };
    open();
    expect(screen.getByText("Gmail refused it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
    cleanup();

    mocks.mutation.data = {
      outcome: "changed",
      notice: "This draft changed in Gmail.",
      view: ready,
    };
    open();
    expect(
      screen.getByText("This draft changed in Gmail."),
    ).toBeInTheDocument();
  });

  it("answers from the ledger for a draft already sent or being sent", () => {
    mocks.query.data = {
      state: "sending",
      since: "2026-11-03T18:00:00.000Z",
    };
    open();
    expect(screen.getByText(/being sent right now/)).toBeInTheDocument();
    cleanup();

    mocks.query.data = {
      state: "sent",
      sentAt: "2026-11-03T18:00:00.000Z",
      url: "https://mail.google.com/mail/u/0/#sent/beef02",
    };
    open();
    expect(screen.getByText(/This draft was already sent/)).toBeInTheDocument();
  });

  it("shows a load error with a retry, and uses a bottom sheet on mobile", () => {
    mocks.query.data = undefined;
    mocks.query.error = { message: "This draft is no longer in Gmail." };
    open();
    expect(
      screen.getByText("This draft is no longer in Gmail."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
    cleanup();

    mocks.mobile = true;
    mocks.query.error = null;
    mocks.query.data = ready;
    open();
    expect(screen.getByRole("dialog")).toHaveTextContent("Send this draft");
  });
});
