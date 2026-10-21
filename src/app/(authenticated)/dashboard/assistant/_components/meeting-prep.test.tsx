// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssistantMeetingPrep,
  PrepConsent,
} from "~/server/assistant/prep/prep.schema";
import { MeetingPrepCard } from "./meeting-prep-card";
import { MeetingPrepResults } from "./meeting-prep-results";

const mocks = vi.hoisted(() => ({
  consentQuery: vi.fn(),
  grant: vi.fn(),
  revoke: vi.fn(),
  prepare: vi.fn(),
  invalidate: vi.fn(),
  prepareState: {
    isPending: false,
    data: undefined as AssistantMeetingPrep | undefined,
    reset: vi.fn(),
  },
}));

vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      assistant: { getPrepConsent: { invalidate: mocks.invalidate } },
    }),
    assistant: {
      getPrepConsent: { useQuery: mocks.consentQuery },
      grantPrepConsent: {
        useMutation: () => ({ mutateAsync: mocks.grant, isPending: false }),
      },
      revokePrepConsent: {
        useMutation: () => ({ mutateAsync: mocks.revoke, isPending: false }),
      },
      prepareMeetings: {
        useMutation: () => ({
          mutateAsync: mocks.prepare,
          ...mocks.prepareState,
        }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));

function consent(overrides: Partial<PrepConsent> = {}): PrepConsent {
  return {
    currentModel: "house/kimi-k3",
    granted: null,
    active: false,
    ...overrides,
  };
}

function prep(): AssistantMeetingPrep {
  return {
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "America/Los_Angeles",
    windowStart: "2026-10-21T07:00:00.000Z",
    windowEnd: "2026-10-22T07:00:00.000Z",
    model: "house/kimi-k3",
    consentGrantedAt: "2026-10-21T17:00:00.000Z",
    events: { status: "ready", notice: null, count: 1 },
    mail: {
      status: "partial",
      notice: "Some related mail could not be read.",
      count: 1,
    },
    modelCalled: true,
    dropped: 1,
    tainted: true,
    items: [
      {
        event: {
          id: "event-1",
          title: "<script>alert(1)</script>",
          start: "2026-10-21T17:00:00.000Z",
          end: "2026-10-21T18:00:00.000Z",
          allDay: false,
          url: "https://calendar.google.com/calendar/event?eid=one",
        },
        sources: [
          {
            kind: "event",
            id: "event-1",
            label: "Roadmap",
            url: "https://calendar.google.com/calendar/event?eid=one",
            tainted: true,
          },
          {
            kind: "message",
            id: "abc123",
            label: "Re: Roadmap",
            url: "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
            tainted: true,
          },
        ],
        summary: "Visit [here](javascript:alert(1)) for pricing.",
        points: [
          {
            text: "Sam asked to cover pricing.",
            sources: [
              {
                kind: "message",
                id: "abc123",
                label: "Re: Roadmap",
                url: "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
                tainted: true,
              },
              {
                kind: "event",
                id: "event-1",
                label: "Roadmap",
                url: null,
                tainted: true,
              },
            ],
          },
        ],
        tainted: true,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prepareState.isPending = false;
  mocks.prepareState.data = undefined;
  mocks.consentQuery.mockReturnValue({
    data: consent(),
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  });
});
afterEach(cleanup);

describe("MeetingPrepCard", () => {
  it("offers no Prepare button until the user agrees for the shown model", async () => {
    render(<MeetingPrepCard />);
    expect(
      screen.queryByRole("button", { name: "Prepare today’s meetings" }),
    ).not.toBeInTheDocument();
    const allow = screen.getByRole("button", { name: "Allow for this model" });
    expect(allow).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(allow).toBeEnabled();
    fireEvent.click(allow);
    await waitFor(() =>
      expect(mocks.grant).toHaveBeenCalledWith({
        model: "house/kimi-k3",
        agree: true,
      }),
    );
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("re-asks when the selected model differs from the consented one", () => {
    mocks.consentQuery.mockReturnValue({
      data: consent({
        currentModel: "claude-sonnet-5-5",
        granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
        active: false,
      }),
      error: null,
      isLoading: false,
      refetch: vi.fn(),
    });
    render(<MeetingPrepCard />);
    expect(
      screen.getByText("Your selected model changed. Review this again."),
    ).toBeInTheDocument();
    expect(screen.getByText("claude-sonnet-5-5")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Prepare today’s meetings" }),
    ).not.toBeInTheDocument();
  });

  it("runs prep only on click, and lets the user revoke", async () => {
    mocks.consentQuery.mockReturnValue({
      data: consent({
        granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
        active: true,
      }),
      error: null,
      isLoading: false,
      refetch: vi.fn(),
    });
    render(<MeetingPrepCard />);
    expect(mocks.prepare).not.toHaveBeenCalled();
    fireEvent.focus(window);
    expect(mocks.prepare).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Prepare today’s meetings" }),
    );
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(mocks.revoke).toHaveBeenCalledTimes(1));
    expect(mocks.prepareState.reset).toHaveBeenCalled();
  });

  it("shows the skeleton while preparing and results afterwards", () => {
    mocks.consentQuery.mockReturnValue({
      data: consent({
        granted: { at: "2026-10-21T10:00:00.000Z", model: "house/kimi-k3" },
        active: true,
      }),
      error: null,
      isLoading: false,
      refetch: vi.fn(),
    });
    mocks.prepareState.isPending = true;
    const { rerender } = render(<MeetingPrepCard />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Reading today’s meetings",
    );
    mocks.prepareState.isPending = false;
    mocks.prepareState.data = prep();
    rerender(<MeetingPrepCard />);
    expect(
      screen.getByRole("region", { name: "Meeting prep results" }),
    ).toBeInTheDocument();
  });
});

describe("MeetingPrepResults", () => {
  it("renders model text as escaped text and links only server-built URLs", () => {
    const { container } = render(<MeetingPrepResults data={prep()} />);
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(
      screen.getByText("Visit [here](javascript:alert(1)) for pricing."),
    ).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://mail.google.com/mail/u/?authuser=me%40example.com#all/abc123",
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(
      screen.getByText("Some related mail could not be read."),
    ).toBeInTheDocument();
    expect(screen.getByText(/1 model point was left out/)).toBeInTheDocument();
    expect(
      screen.getByText("10:00 AM – 11:00 AM · 2 sources"),
    ).toBeInTheDocument();
  });

  it("says when nothing went to the model", () => {
    const data = prep();
    data.modelCalled = false;
    data.items = [];
    data.events = { status: "ready", notice: null, count: 0 };
    render(<MeetingPrepResults data={data} />);
    expect(
      screen.getByText("No meetings today, so nothing was sent to the model."),
    ).toBeInTheDocument();
  });
});
