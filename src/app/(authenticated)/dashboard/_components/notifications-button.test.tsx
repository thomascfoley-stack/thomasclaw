// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { SetupNotice } from "./use-setup-notices";

const notices = vi.hoisted(() => ({ current: [] as SetupNotice[] }));
vi.mock("./use-setup-notices", () => ({
  useSetupNotices: () => notices.current,
}));

import { NotificationsButton } from "./notifications-button";

afterEach(cleanup);

it("offers Dismiss only on a notice that has one", async () => {
  const onDismiss = vi.fn();
  const missingKey: SetupNotice = {
    id: "ai-key",
    tone: "error",
    title: "Add your AI key",
    detail: "Chat is off until you do.",
    href: "/key",
    action: "Add key",
  };
  notices.current = [missingKey];
  const { rerender } = render(<NotificationsButton side="bottom" />);
  await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
  expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();

  notices.current = [
    missingKey,
    {
      id: "auto-runs",
      tone: "info",
      title: "This runs by itself on your AI key",
      detail: "Smoke break.",
      href: "/schedules",
      action: "Choose what runs",
      onDismiss,
    },
  ];
  rerender(<NotificationsButton side="bottom" />);
  // Not "need you": this one only tells.
  expect(
    screen.getByRole("button", { name: "Notifications (2)", hidden: true }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

it("breaks a long link in a notice, which can quote somebody's task", async () => {
  const detail = `"Check https://docs.example.com/${"a1B2".repeat(12)}" comes back every year.`;
  notices.current = [
    {
      id: "auto-runs",
      tone: "info",
      title: "Every year",
      detail,
      href: "/schedules",
      action: "Look",
    },
  ];
  render(<NotificationsButton side="bottom" />);
  await userEvent.click(screen.getByRole("button", { name: /Notifications/ }));
  expect(screen.getByText(detail)).toHaveClass("break-words");
});
