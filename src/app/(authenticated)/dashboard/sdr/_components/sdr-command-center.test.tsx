// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { SDR_LIMITS } from "~/server/sdr/config";
import { laneDefaults } from "~/server/sdr/lane-settings";
import { CampaignRow } from "./campaign-row";
import { LanesView } from "./lanes-view";
import { RunRow } from "./run-row";
import { SettingsView } from "./settings-view";
import { SetupChecklist } from "./setup-checklist";

const mocks = vi.hoisted(() => {
  const runLaneNow = vi.fn();
  const setPaused = vi.fn();
  const updateLane = vi.fn();
  const assignCampaign = vi.fn();
  const setCampaignStatus = vi.fn();
  const generic = vi.fn();
  const mutation = (fn: typeof generic) => () => ({
    mutateAsync: fn,
    isPending: false,
    data: undefined,
  });
  return {
    runLaneNow,
    setPaused,
    updateLane,
    assignCampaign,
    setCampaignStatus,
    generic,
    mutation,
  };
});
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      sdr: {
        getOverview: { invalidate: vi.fn() },
        getRuns: { invalidate: vi.fn() },
        getCampaigns: { invalidate: vi.fn() },
      },
    }),
    sdr: {
      runLaneNow: { useMutation: mocks.mutation(mocks.runLaneNow) },
      setPaused: { useMutation: mocks.mutation(mocks.setPaused) },
      setKeys: { useMutation: mocks.mutation(mocks.generic) },
      updateSettings: { useMutation: mocks.mutation(mocks.generic) },
      updateLane: { useMutation: mocks.mutation(mocks.updateLane) },
      testConnections: { useMutation: mocks.mutation(mocks.generic) },
      assignCampaign: { useMutation: mocks.mutation(mocks.assignCampaign) },
      setCampaignStatus: {
        useMutation: mocks.mutation(mocks.setCampaignStatus),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
  showSuccessToast: vi.fn(),
  showTrpcErrorToast: vi.fn(),
}));

type Overview = RouterOutputs["sdr"]["getOverview"];
type Lane = Overview["lanes"][number];

const stored: Lane["stored"] = {
  cron: null,
  catchUpMinutes: null,
  perRun: null,
  perDay: null,
  cooldownDays: null,
  maxScreened: null,
  lookbackDays: null,
  autoPauseAfter: null,
  titlesPrimary: [],
  titlesSecondary: [],
};

function lane(over: Partial<Lane>): Lane {
  const id = over.lane ?? "email_outbound";
  const d = laneDefaults(id);
  const effective = {
    ...d,
    titlesPrimary: [...d.titlesPrimary],
    titlesSecondary: [...d.titlesSecondary],
  };
  return {
    lane: "email_outbound",
    label: "SDR 1",
    title: "Daily email outbound",
    scheduleLabel: "Weekdays every 30 min, 6:10 to 8:40 AM PT",
    cron: "10,40 6-8 * * 1-5",
    schedule: {
      kind: "window",
      days: "weekdays",
      startHour: 6,
      endHour: 8,
      everyMinutes: 30,
      minuteOffset: 10,
    },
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
    stored,
    effective,
    defaults: effective,
    campaign: {
      id: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
      name: "Thomas Email Daily",
    },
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
    emailCampaignName: "Thomas Email Daily",
    emailTemplateId: "01a19d93-9430-791e-b90d-24c8dd8b24c8",
    linkedinCampaignId: "01a18ec7-c6bc-75f5-be0e-2b4632feb162",
    linkedinCampaignName: null,
    reservedCompanies: ["Cursor", "OpenAI"],
    competitorCompanies: ["Neo4j"],
    emailRamp: [
      { from: "0000-01-01", cap: 20 },
      { from: "2026-11-09", cap: 30 },
    ],
    emailRampIsDefault: true,
    updatedByEmail: null,
    updatedAt: new Date("2026-11-04T10:00:00Z"),
  },
  limits: SDR_LIMITS,
  schedules: null,
  lanes: [
    lane({}),
    lane({
      lane: "reply_watch",
      label: "SDR 5",
      title: "Reply and meeting watch",
      linearOps: ["viewer"],
      paused: false,
      pausedReason: null,
      capToday: null,
      enrolledToday: 0,
      campaign: null,
    }),
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.runLaneNow.mockResolvedValue({ dispatched: true });
  mocks.updateLane.mockResolvedValue({ ok: true });
  mocks.assignCampaign.mockResolvedValue({});
  mocks.setCampaignStatus.mockResolvedValue({});
});
afterEach(() => cleanup());

describe("SDR command center", () => {
  it("shows each lane's schedule, state, campaign and today's count against its cap, in SDR order", () => {
    render(<LanesView overview={overview} />);
    const email = screen.getByText("Daily email outbound");
    const watch = screen.getByText("Reply and meeting watch");
    expect(
      email.compareDocumentPosition(watch) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Not started yet")).toBeInTheDocument();
    expect(screen.getByText("Thomas Email Daily")).toBeInTheDocument();
    expect(screen.getByText(/3 of 20/)).toBeInTheDocument();
    expect(
      screen.getByText("Cap ramps to 30 on 2026-11-09."),
    ).toBeInTheDocument();
  });

  it("keeps the live run behind a dialog and disables both runs until the lane's keys are set", () => {
    render(<LanesView overview={overview} />);
    const [emailDry, watchDry] = screen.getAllByRole("button", {
      name: /dry run/i,
    });
    expect(emailDry).toBeEnabled();
    // SDR 5 needs Linear, which is not set.
    expect(watchDry).toBeDisabled();
    const [emailLive, watchLive] = screen.getAllByRole("button", {
      name: /live run/i,
    });
    expect(emailLive).toBeEnabled();
    expect(watchLive).toBeDisabled();
  });

  it("starts a dry run, and a live canary with a limit of 1 by default", async () => {
    render(<LanesView overview={{ ...overview, lanes: [lane({})] }} />);
    fireEvent.click(screen.getByRole("button", { name: /dry run/i }));
    expect(mocks.runLaneNow).toHaveBeenCalledWith({
      lane: "email_outbound",
      mode: "dry_run",
    });

    fireEvent.click(screen.getByRole("button", { name: /live run/i }));
    expect(
      await screen.findByLabelText(/people to enrol at most/i),
    ).toHaveValue(1);
    fireEvent.click(screen.getByRole("button", { name: /start live run/i }));
    await waitFor(() =>
      expect(mocks.runLaneNow).toHaveBeenLastCalledWith({
        lane: "email_outbound",
        mode: "live",
        limitOverride: 1,
      }),
    );
  });

  it("saves a lane's own caps and schedule from its settings sheet, null meaning the default", async () => {
    render(<LanesView overview={{ ...overview, lanes: [lane({})] }} />);
    fireEvent.click(screen.getByRole("button", { name: /settings/i }));
    const perRun = await screen.findByLabelText("A run");
    expect(perRun).toHaveAttribute("placeholder", "10 (default)");
    fireEvent.change(perRun, { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("A day"), {
      target: { value: "25" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));
    await waitFor(() => expect(mocks.updateLane).toHaveBeenCalledTimes(1));
    expect(mocks.updateLane.mock.calls[0]![0]).toMatchObject({
      lane: "email_outbound",
      cron: null,
      perRun: 4,
      perDay: 25,
      cooldownDays: null,
      titlesPrimary: [],
      tokenBudget: 1_200_000,
    });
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
      <RunRow
        laneLabel="SDR 1 email"
        run={{ ...base, status: "failed", error: "Enrol call failed: timeout" }}
      />,
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText("Succeeded")).not.toBeInTheDocument();
    rerender(
      <RunRow
        laneLabel="SDR 1 email"
        run={{
          ...base,
          status: "blocked",
          blockedReason: "monaco_identity_mismatch",
        }}
      />,
    );
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The Monaco key acts as someone other than the configured user",
      ),
    ).toBeInTheDocument();
  });

  it("says which keys are set without ever showing one", () => {
    render(<SettingsView overview={overview} />);
    expect(
      screen.getByPlaceholderText("Set: leave empty to keep"),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Not set")).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Cursor/)).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Neo4j/)).toBeInTheDocument();
    expect(screen.getByText(/today it is 20/)).toBeInTheDocument();
  });

  it("lists what setup is left, in order, and goes away when done", () => {
    const { rerender } = render(<SetupChecklist overview={overview} />);
    expect(screen.getByText(/Setup: 3 steps left/)).toBeInTheDocument();
    rerender(
      <SetupChecklist
        overview={{
          ...overview,
          configured: { ...overview.configured, linearKey: true },
          settings: {
            ...overview.settings,
            linkedinCampaignName: "Agent Native LinkedIn - Thomas",
          },
          lanes: [
            lane({
              paused: false,
              lastRun: {
                id: "r",
                status: "succeeded",
                mode: "dry_run",
                trigger: "manual",
                startedAt: new Date(),
                finishedAt: new Date(),
                blockedReason: null,
              },
            }),
          ],
        }}
      />,
    );
    expect(screen.queryByText(/Setup:/)).not.toBeInTheDocument();
  });

  it("points a lane at a campaign only after a confirm, and pauses one in a click", async () => {
    render(
      <CampaignRow
        busy={false}
        campaign={{
          id: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
          name: "Thomas Email Daily",
          status: "active",
          templateId: "t",
          templateName: "Random Email Thomas 1028",
          createdAt: "2026-10-28T10:00:00Z",
          endDate: null,
          prioritized: false,
          usedBy: ["email_outbound"],
        }}
      />,
    );
    expect(screen.getByText("SDR 1 enrols here")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /use for sdr 1/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /use for sdr 3/i }));
    expect(mocks.assignCampaign).not.toHaveBeenCalled();
    fireEvent.click(
      await screen.findByRole("button", { name: /^use for sdr 3$/i }),
    );
    await waitFor(() =>
      expect(mocks.assignCampaign).toHaveBeenCalledWith({
        lane: "linkedin_outbound",
        campaignId: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /pause/i }));
    await waitFor(() =>
      expect(mocks.setCampaignStatus).toHaveBeenCalledWith({
        campaignId: "01a19d93-cc30-7349-9afe-7f278f1a7f8c",
        status: "paused",
      }),
    );
  });
});
