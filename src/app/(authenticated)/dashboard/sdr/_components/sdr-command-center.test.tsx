// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { LanesView } from "./lanes-view";
import { RunRow } from "./run-row";
import { SettingsView } from "./settings-view";

const mocks = vi.hoisted(() => {
  const runLaneNow = vi.fn();
  const setPaused = vi.fn();
  const generic = vi.fn();
  const mutation = (fn: typeof generic) => () => ({
    mutateAsync: fn,
    isPending: false,
    data: undefined,
  });
  return { runLaneNow, setPaused, generic, mutation };
});
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      sdr: {
        getOverview: { invalidate: vi.fn() },
        getRuns: { invalidate: vi.fn() },
      },
    }),
    sdr: {
      runLaneNow: { useMutation: mocks.mutation(mocks.runLaneNow) },
      setPaused: { useMutation: mocks.mutation(mocks.setPaused) },
      setKeys: { useMutation: mocks.mutation(mocks.generic) },
      updateSettings: { useMutation: mocks.mutation(mocks.generic) },
      testConnections: { useMutation: mocks.mutation(mocks.generic) },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
  showSuccessToast: vi.fn(),
  showTrpcErrorToast: vi.fn(),
}));

type Overview = RouterOutputs["sdr"]["getOverview"];

function lane(over: Partial<Overview["lanes"][number]>): Overview["lanes"][number] {
  return {
    lane: "email_outbound",
    label: "SDR 1",
    title: "Daily email outbound",
    scheduleLabel: "Weekdays every 30 min, 6:10 to 8:40 AM PT",
    cron: "10,40 6-8 * * 1-5",
    monacoTools: ["get_me", "list_contacts"],
    linearOps: [],
    paused: true,
    pausedReason: "new",
    tokenBudget: 1_200_000,
    consecutiveFailures: 0,
    running: false,
    lastRunAt: null,
    nextFireAt: new Date("2026-11-05T14:10:00Z"),
    enrolledToday: 3,
    capToday: 20,
    lastRun: null,
    ...over,
  };
}

const overview: Overview = {
  ptDate: "2026-11-04",
  paused: false,
  configured: {
    monacoKey: true,
    monacoKeySetAt: new Date("2026-11-04T10:00:00Z"),
    linearKey: false,
    linearKeySetAt: null,
    qstash: true,
    cronSecret: true,
    replyModel: true,
  },
  settings: {
    monacoMcpUrl: "https://mcp.monaco.com",
    monacoUserId: "01a07e48-13a5-7b86-96d7-a34da1ff1ff6",
    linearProjectId: "89d4f3eb-407d-4a48-a9a9-1f08727adad1",
    linearAssigneeEmail: "thomas@hydradb.com",
    emailCampaignId: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
    emailTemplateId: "01a19d93-9430-791e-b90d-24c8dd8b24c8",
    linkedinCampaignId: "01a18ec7-c6bc-75f5-be0e-2b4632feb162",
    reservedCompanies: ["Cursor", "OpenAI"],
    updatedByEmail: null,
    updatedAt: new Date("2026-11-04T10:00:00Z"),
  },
  schedules: null,
  lanes: [
    lane({}),
    lane({
      lane: "reply_watch",
      label: "SDR 5",
      title: "Reply and meeting watch",
      paused: false,
      pausedReason: null,
      capToday: null,
      enrolledToday: 0,
    }),
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.runLaneNow.mockResolvedValue({ dispatched: true });
});
afterEach(() => cleanup());

describe("SDR command center", () => {
  it("shows each lane's schedule, pause state and today's count against its cap", () => {
    render(<LanesView overview={overview} />);
    expect(screen.getByText("SDR 1: Daily email outbound")).toBeInTheDocument();
    expect(screen.getByText("Paused until its canary passes")).toBeInTheDocument();
    expect(screen.getByText("3 / 20")).toBeInTheDocument();
    expect(screen.getByText("SDR 5: Reply and meeting watch")).toBeInTheDocument();
  });

  it("starts a dry run, and a live canary with a limit of 1 by default", async () => {
    render(<LanesView overview={{ ...overview, lanes: [lane({})] }} />);
    fireEvent.click(screen.getByRole("button", { name: /dry run/i }));
    expect(mocks.runLaneNow).toHaveBeenCalledWith({ lane: "email_outbound", mode: "dry_run" });

    fireEvent.click(screen.getByRole("button", { name: /live run/i }));
    expect(await screen.findByLabelText(/people to enrol at most/i)).toHaveValue(1);
    fireEvent.click(screen.getByRole("button", { name: /start live run/i }));
    await waitFor(() =>
      expect(mocks.runLaneNow).toHaveBeenLastCalledWith({
        lane: "email_outbound",
        mode: "live",
        limitOverride: 1,
      }),
    );
  });

  it("never shows a failed or blocked run as succeeded", () => {
    const base = {
      id: "r1",
      lane: "email_outbound",
      trigger: "schedule",
      mode: "live",
      limitOverride: null,
      tokenBudget: 1_200_000,
      inputTokens: 0,
      outputTokens: 0,
      startedByEmail: null,
      startedAt: new Date("2026-11-04T14:10:00Z"),
      finishedAt: new Date("2026-11-04T14:11:00Z"),
      counts: {},
      lines: [],
      blockedReason: null,
      error: null,
    };
    const { rerender } = render(
      <RunRow laneLabel="SDR 1 email" run={{ ...base, status: "failed", error: "Enrol call failed: timeout" }} />,
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Succeeded")).not.toBeInTheDocument();
    rerender(
      <RunRow laneLabel="SDR 1 email" run={{ ...base, status: "blocked", blockedReason: "monaco_identity_mismatch" }} />,
    );
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(
      screen.getByText("The Monaco key acts as someone other than the configured user"),
    ).toBeInTheDocument();
  });

  it("says which keys are set without ever showing one", () => {
    render(<SettingsView overview={overview} />);
    expect(screen.getByPlaceholderText("Set: leave empty to keep")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Not set")).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Cursor/)).toBeInTheDocument();
  });
});
