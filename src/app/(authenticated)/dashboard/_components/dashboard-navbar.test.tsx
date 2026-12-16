// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "~/components/ui/tooltip";

const mocks = vi.hoisted(() => ({
  status: {
    current: undefined as
      | {
          hasInstance: boolean;
          redoOnboarding: boolean;
          hydraConfigured: boolean;
        }
      | undefined,
  },
  logOut: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getStatus: { useQuery: () => ({ data: mocks.status.current }) },
    },
  },
}));
vi.mock("./log-out", () => ({ logOut: mocks.logOut }));
vi.mock("./use-timezone-fix", () => ({ useTimezoneFix: () => undefined }));
vi.mock("./notifications-button", () => ({ NotificationsButton: () => null }));
vi.mock("./add-knowledge-dialog", () => ({
  AddKnowledgeDialog: () => <button type="button">Add knowledge</button>,
}));

import { DashboardNavbar } from "./dashboard-navbar";

const ready = { hasInstance: true, redoOnboarding: false };
const show = () =>
  render(
    <TooltipProvider>
      <DashboardNavbar canSeeRadar canSeeSdr />
    </TooltipProvider>,
  );

beforeEach(() => {
  mocks.logOut.mockReset();
  mocks.status.current = { ...ready, hydraConfigured: true };
});

afterEach(cleanup);

describe("DashboardNavbar", () => {
  it("has the chats button for everyone with an agent, not during setup", () => {
    const { unmount } = show();
    expect(screen.getByRole("button", { name: /chats/i })).toBeInTheDocument();
    unmount();

    mocks.status.current = {
      ...ready,
      redoOnboarding: true,
      hydraConfigured: true,
    };
    show();
    expect(screen.queryByRole("button", { name: /chats/i })).toBeNull();
  });

  it("always offers knowledge and the graph, and the lab only with HydraDB", () => {
    for (const status of [undefined, { ...ready, hydraConfigured: false }]) {
      mocks.status.current = status;
      const { unmount } = show();
      expect(screen.getByText("Add knowledge")).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "Context graph" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Lab" })).toBeNull();
      unmount();
    }
    mocks.status.current = { ...ready, hydraConfigured: true };
    show();
    expect(screen.getByRole("link", { name: "Lab" })).toBeInTheDocument();
  });

  it("lists under More what a phone has no room for", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "More" }));

    const more = within(screen.getByRole("dialog", { name: "More" }));
    expect(more.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Context graph",
      "Lab",
      "Radar",
      "SDR",
    ]);
    expect(
      more.getByRole("button", { name: "Dark theme" }),
    ).toBeInTheDocument();
    await user.click(more.getByRole("button", { name: "Log out" }));
    expect(mocks.logOut).toHaveBeenCalledTimes(1);
  });
});
