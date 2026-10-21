// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantBrief } from "~/server/assistant/brief/brief.schema";
import { BriefResults } from "./brief-results";
import { AssistantPageClient } from "./assistant-page-client";

const { useQuery, refetch } = vi.hoisted(() => ({
  useQuery: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock("~/clients/trpc", () => ({
  trpc: { assistant: { getBrief: { useQuery } } },
}));
vi.mock("./meeting-prep-card", () => ({ MeetingPrepCard: () => null }));
vi.mock("./reply-draft-dialog", () => ({
  ReplyDraftDialog: () => <button type="button">Draft reply</button>,
}));
vi.mock("./memory-card", () => ({ MemoryCard: () => null }));
vi.mock("./whatsapp-link-card", () => ({ WhatsAppLinkCard: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
// The thread controls have their own queries and mutations; this file only
// exercises the brief.
vi.mock("./assistant-thread-controls", () => ({
  AssistantThreadControls: () => null,
}));
vi.mock("./daily-brief-schedule", () => ({
  DailyBriefSchedule: () => null,
}));

function brief(): AssistantBrief {
  return {
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "America/Los_Angeles",
    windowStart: "2026-10-21T07:00:00.000Z",
    windowEnd: "2026-10-22T07:00:00.000Z",
    mail: { status: "ready", notice: null, items: [] },
    meetings: { status: "ready", notice: null, items: [] },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  useQuery.mockReturnValue({
    data: undefined,
    error: null,
    isFetching: false,
    refetch,
  });
});
afterEach(cleanup);

describe("BriefResults", () => {
  it("distinguishes ready-empty sources from unavailable sources", () => {
    const data = brief();
    const { rerender } = render(<BriefResults data={data} />);
    expect(
      screen.getByText("No meetings found for today."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No messages found in this sample."),
    ).toBeInTheDocument();
    data.mail.status = "unavailable";
    data.mail.notice = "Reconnect Gmail to review metadata.";
    data.meetings.status = "unavailable";
    rerender(<BriefResults data={data} />);
    expect(
      screen.queryByText("No meetings found for today."),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("No messages found in this sample."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Reconnect Gmail to review metadata."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Unavailable")).toHaveLength(2);
  });

  it("labels partial results and preserves source notices", () => {
    const data = brief();
    data.mail.status = "partial";
    data.mail.notice = "Some metadata was omitted.";
    data.meetings.status = "partial";
    data.meetings.notice = "Calendar response was incomplete.";
    render(<BriefResults data={data} />);
    expect(screen.getAllByText("Partial results")).toHaveLength(2);
    expect(screen.getByText("Some metadata was omitted.")).toBeInTheDocument();
    expect(
      screen.getByText("Calendar response was incomplete."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No messages returned in these partial results."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("No meetings returned in these partial results."),
    ).toBeInTheDocument();
  });

  it("escapes source text, renders safe links, and formats dates in the brief timezone", () => {
    const data = brief();
    data.mail.items = [
      {
        id: "mail",
        from: "<img src=x onerror=alert(1)>",
        subject: "[click](javascript:alert(1))",
        url: "https://mail.google.com/mail/u/0/#inbox/mail",
        tainted: true,
      },
    ];
    data.meetings.items = [
      {
        id: "meeting",
        title: "<script>alert(1)</script>",
        start: "2026-10-21T18:00:00Z",
        end: "2026-10-21T19:00:00Z",
        allDay: false,
        url: "https://calendar.google.com/calendar/event?eid=meeting",
        tainted: true,
      },
      {
        id: "all-day",
        title: "Offsite",
        start: "2026-10-21",
        end: "2026-10-22",
        allDay: true,
        url: "javascript:alert(1)",
        tainted: true,
      },
    ];
    const { container } = render(<BriefResults data={data} />);
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(
      screen.getByText("[click](javascript:alert(1))"),
    ).toBeInTheDocument();
    expect(container.querySelector("script, img, iframe")).toBeNull();
    expect(
      screen.getByText("Oct 21, 11:00 AM – Oct 21, 12:00 PM"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("All day · Oct 21 (ends Oct 22, exclusive)"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(2);
    for (const link of screen.getAllByRole("link")) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
    }
    expect(
      within(
        screen.getByRole("region", { name: "Inbox review candidates" }),
      ).getByText(/not proof a reply is required/),
    ).toBeInTheDocument();
  });
});

describe("AssistantPageClient", () => {
  it("disables automatic fetching and only refetches on explicit generation", () => {
    render(<AssistantPageClient />);
    expect(useQuery).toHaveBeenCalledWith(undefined, {
      enabled: false,
      retry: false,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      gcTime: 0,
    });
    fireEvent.focus(window);
    expect(refetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Generate brief" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("replaces old results while generating and offers an explicit error retry", () => {
    const data = brief();
    useQuery.mockReturnValue({ data, error: null, isFetching: false, refetch });
    const { rerender } = render(<AssistantPageClient />);
    expect(
      screen.getByRole("region", { name: "Generated brief" }),
    ).toBeInTheDocument();
    useQuery.mockReturnValue({ data, error: null, isFetching: true, refetch });
    rerender(<AssistantPageClient />);
    expect(
      screen.queryByRole("region", { name: "Generated brief" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Reviewing sources");
    expect(
      screen.getByRole("button", { name: "Generating brief…" }),
    ).toBeDisabled();
    useQuery.mockReturnValue({
      data,
      error: new Error("private provider detail"),
      isFetching: false,
      refetch,
    });
    rerender(<AssistantPageClient />);
    expect(
      screen.queryByRole("region", { name: "Generated brief" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("private provider detail"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry brief" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("offers the draft write only when the server says the flag is on", () => {
    const data = brief();
    data.mail.items = [
      {
        id: "mail",
        from: "sender@example.com",
        subject: "Hi",
        url: "https://mail.google.com/mail/u/0/#inbox/mail",
        tainted: true,
      },
    ];
    useQuery.mockReturnValue({ data, error: null, isFetching: false, refetch });
    const { rerender } = render(<AssistantPageClient />);
    expect(
      screen.queryByRole("button", { name: "Draft reply" }),
    ).not.toBeInTheDocument();
    rerender(<AssistantPageClient draftsEnabled />);
    expect(
      screen.getByRole("button", { name: "Draft reply" }),
    ).toBeInTheDocument();
  });
});
