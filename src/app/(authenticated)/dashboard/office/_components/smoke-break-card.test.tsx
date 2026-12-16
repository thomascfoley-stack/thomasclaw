// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setMine: vi.fn(),
  setSpace: vi.fn(),
  refreshBell: vi.fn(),
}));
vi.mock("~/clients/trpc", () => {
  const invalidate = { invalidate: vi.fn() };
  const mutation = (mutateAsync: unknown) => ({
    useMutation: () => ({ isPending: false, mutateAsync }),
  });
  const start = mutation(vi.fn());
  return {
    trpc: {
      useUtils: () => ({
        office: {
          getSmokeBreaks: invalidate,
          spaces: { getSmokeBreaks: invalidate },
        },
        trustclaw: { getAutoRuns: { invalidate: mocks.refreshBell } },
      }),
      office: {
        setSmokeBreakSettings: mutation(mocks.setMine),
        runSmokeBreakNow: start,
        spaces: {
          setSettings: mutation(mocks.setSpace),
          runSmokeBreakNow: start,
        },
      },
    },
  };
});

import { SmokeBreakCard, type SmokeBreakNight } from "./smoke-break-card";

const card = {
  data: {
    enabled: true,
    email: true,
    emailTo: "ada@example.com",
    timezone: "UTC",
    nextRunAt: null,
    hasClaude: false,
    breaks: [],
  },
  isLoading: false,
  error: null,
  nowMs: 0,
  replaying: false,
  onReplay: vi.fn(),
  onStopReplay: vi.fn(),
};

const space = {
  id: "space_1",
  name: "Sales",
  role: "owner" as "owner" | "member",
  ownerName: "Ana",
};

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

// The bell names the smoke break while it is on, and sits on the same page.
it("updates the bell when the nightly break is turned off", async () => {
  render(<SmokeBreakCard {...card} />);
  await userEvent.click(screen.getByRole("switch", { name: "Nightly" }));
  expect(mocks.setMine).toHaveBeenCalledWith({ enabled: false });
  await waitFor(() => expect(mocks.refreshBell).toHaveBeenCalledTimes(1));
});

it("updates it for a space's break too", async () => {
  render(<SmokeBreakCard {...card} space={space} />);
  await userEvent.click(screen.getByRole("switch", { name: "Nightly" }));
  expect(mocks.setSpace).toHaveBeenCalledWith(
    expect.objectContaining({ spaceId: "space_1", smokeBreakEnabled: false }),
  );
  await waitFor(() => expect(mocks.refreshBell).toHaveBeenCalledTimes(1));
});

// It runs on the owner's AI key.
it("lets only the owner of a space start one or switch it", () => {
  const { rerender } = render(<SmokeBreakCard {...card} space={space} />);
  expect(screen.getByRole("button", { name: "Smoke break now" })).toBeVisible();

  rerender(<SmokeBreakCard {...card} space={{ ...space, role: "member" }} />);
  expect(screen.queryByRole("button", { name: "Smoke break now" })).toBeNull();
  expect(screen.getByRole("switch", { name: "Nightly" })).toBeDisabled();
  expect(screen.getByRole("switch", { name: "Email me" })).toBeEnabled();
  expect(
    screen.getByText(
      "Only Ana can start a smoke break. It runs on their AI key.",
    ),
  ).toBeVisible();
});

it.each([null, space])("has one name, and says nothing twice", (where) => {
  const { container } = render(
    <SmokeBreakCard
      {...card}
      data={{ ...card.data, enabled: false }}
      space={where}
    />,
  );
  expect(container.textContent).not.toMatch(/free time/i);
  // The switch says that.
  expect(container.textContent).not.toMatch(/\bOff\b/);
});

it("doesn't call a run started by hand last night", () => {
  const failed: SmokeBreakNight = {
    id: "night_1",
    spaceId: null,
    dayKey: "2026-12-15",
    trigger: "manual",
    status: "failed",
    startedAt: "2026-12-15T12:00:00Z",
    finishedAt: null,
    participants: [],
    transcript: [],
    verdict: null,
    quiet: {},
    emails: {},
    round: 3,
    context: null,
    emailTo: null,
    emailSentAt: null,
    emailError: null,
    error: "The AI's answer couldn't be read. Try again.",
  };
  render(
    <SmokeBreakCard {...card} data={{ ...card.data, breaks: [failed] }} />,
  );
  expect(
    screen.getByText(
      "The last one failed: The AI's answer couldn't be read. Try again.",
    ),
  ).toBeVisible();
});
