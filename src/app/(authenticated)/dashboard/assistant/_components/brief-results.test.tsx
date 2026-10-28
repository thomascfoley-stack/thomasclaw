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
vi.mock("./inbox-sorting-card", () => ({ InboxSortingCard: () => null }));

function brief(): AssistantBrief {
  return {
    generatedAt: "2026-10-21T18:00:00.000Z",
    timezone: "America/Los_Angeles",
    windowStart: "2026-10-21T07:00:00.000Z",
    windowEnd: "2026-10-22T07:00:00.000Z",
    mail: {
      status: "ready",
      notice: null,
      items: [],
      sorting: { model: null, notice: null, byRules: 0, byModel: 0, failed: 0 },
    },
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
        verdict: "not_sorted",
        reason: null,
        decidedBy: null,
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
      within(screen.getByRole("region", { name: "Inbox" })).getByText(
        /not proof a reply is required/,
      ),
    ).toBeInTheDocument();
  });

  it("groups sorted mail with its reasons and keeps can wait folded", () => {
    const data = brief();
    const item = {
      from: "sender@example.com",
      url: "https://mail.google.com/mail/u/0/#inbox/mail",
      tainted: true as const,
    };
    data.mail.items = [
      {
        ...item,
        id: "a",
        subject: "Payment failed",
        verdict: "needs_you",
        reason: "Your card was declined; the store pauses Friday.",
        decidedBy: "model:house/kimi-k3",
      },
      {
        ...item,
        id: "b",
        subject: "Weekly digest",
        verdict: "can_wait",
        reason: "Gmail filed it under Promotions or Social.",
        decidedBy: "rule:category",
      },
    ];
    data.mail.sorting = {
      model: "house/kimi-k3",
      notice: "1 of 2 messages could not be sorted.",
      byRules: 1,
      byModel: 1,
      failed: 0,
    };
    render(<BriefResults data={data} />);
    expect(screen.getByText(/sorted by house\/kimi-k3/)).toBeInTheDocument();
    const needsYou = screen.getByRole("region", { name: "Needs you · 1" });
    expect(within(needsYou).getByText("Payment failed")).toBeInTheDocument();
    expect(
      within(needsYou).getByText(
        "Your card was declined; the store pauses Friday.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("1 of 2 messages could not be sorted."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Weekly digest")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Can wait · 1/ }));
    expect(screen.getByText("Weekly digest")).toBeInTheDocument();
    expect(screen.queryByText(/Not sorted ·/)).not.toBeInTheDocument();
  });

  it("lists unsorted mail under its own heading when no model sorted it", () => {
    const data = brief();
    data.mail.items = [
      {
        id: "a",
        from: "sender@example.com",
        subject: "Hello",
        url: "https://mail.google.com/mail/u/0/#inbox/mail",
        verdict: "not_sorted",
        reason: null,
        decidedBy: null,
        tainted: true,
      },
    ];
    render(<BriefResults data={data} />);
    expect(screen.getByText(/rules only/)).toBeInTheDocument();
    expect(screen.queryByText(/Needs you ·/)).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Not sorted · 1" })).getByText(
        "Hello",
      ),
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
        verdict: "not_sorted",
        reason: null,
        decidedBy: null,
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
