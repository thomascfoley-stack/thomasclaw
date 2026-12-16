// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  unseat: vi.fn<(input: object) => Promise<object>>(),
  setSharing: vi.fn<(input: object) => Promise<object>>(),
  shareResult: vi.fn<(input: object) => Promise<object>>(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("./pixel-canvas", () => ({ PixelCanvas: () => null }));
vi.mock("~/clients/trpc", () => {
  const invalidate = { invalidate: vi.fn() };
  const mutation = (mutateAsync: unknown) => ({
    useMutation: () => ({ isPending: false, mutateAsync }),
  });
  return {
    trpc: {
      useUtils: () => ({
        office: {
          spaces: {
            mySeats: invalidate,
            getOffice: invalidate,
            listItems: invalidate,
          },
        },
      }),
      trustclaw: {
        setActiveConversation: mutation(vi.fn()),
        runCronJobNow: mutation(vi.fn()),
        toggleCronJob: mutation(vi.fn()),
        updateSettings: mutation(vi.fn()),
      },
      office: {
        spaces: {
          list: { useQuery: () => ({ data: [{ id: "team", name: "Team" }] }) },
          mySeats: {
            useQuery: () => ({
              data: [
                {
                  spaceId: "team",
                  spaceName: "Team",
                  botId: "app:schedule:job-1",
                  headline: "Counts orders",
                  shareWork: true,
                },
              ],
            }),
          },
          seat: mutation(vi.fn()),
          unseat: mutation(mocks.unseat),
          setSharing: mutation(mocks.setSharing),
          shareTaskResult: mutation(mocks.shareResult),
        },
      },
    },
  };
});

import { BotDetail } from "./bot-detail";
import type { OfficeBot } from "./office-model";

const bot: OfficeBot = {
  id: "app:schedule:job-1",
  source: "app",
  kind: "schedule",
  name: "Weekly numbers",
  team: "Scheduled tasks",
  role: null,
  status: "idle",
  currentTask: null,
  lastActiveAt: null,
  waitingOn: [],
  recentActivity: [],
  action: { kind: "schedule", jobId: "job-1", enabled: true },
};

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

// On a space's floor a bot's id also says whose it is; the seat is kept under
// the bot's own.
it("seats and unseats your bot from the space's floor too", async () => {
  render(
    <BotDetail
      bot={{ ...bot, id: `space:ana:${bot.id}` }}
      place="desk"
      nowMs={0}
      feedName={null}
      hiddenByFilter={false}
      space={{
        id: "team",
        name: "Team",
        botId: bot.id,
        owner: { name: "Ana", mine: true },
        via: "Claw",
        shared: true,
        headline: "Counts orders",
      }}
    />,
  );
  const seat = { spaceId: "team", botId: bot.id };
  const seated = screen.getByRole("switch", { name: /Seated in Team/ });
  expect(seated).toBeChecked();
  expect(screen.getByDisplayValue("Counts orders")).toBeVisible();

  await userEvent.click(screen.getByRole("switch", { name: "Share its work" }));
  expect(mocks.setSharing).toHaveBeenCalledWith({ ...seat, shareWork: false });
  await userEvent.click(
    screen.getByRole("button", { name: "Share latest result" }),
  );
  expect(mocks.shareResult).toHaveBeenCalledWith({
    spaceId: "team",
    jobId: "job-1",
  });
  await userEvent.click(seated);
  expect(mocks.unseat).toHaveBeenCalledWith(seat);
});
