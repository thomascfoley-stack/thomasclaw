// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invite: vi.fn<(input: object) => Promise<object>>(),
  copy: vi.fn<(text: string) => Promise<void>>(),
}));
vi.mock("~/clients/trpc", () => {
  const invalidate = { invalidate: vi.fn() };
  return {
    trpc: {
      useUtils: () => ({
        office: { spaces: { get: invalidate, getLog: invalidate } },
      }),
      office: {
        spaces: {
          invite: {
            useMutation: () => ({
              isPending: false,
              mutateAsync: mocks.invite,
            }),
          },
        },
      },
    },
  };
});

import { InviteDialog } from "./invite-dialog";

const url = "https://claw.example/dashboard/office/join/join_abc";

async function makeLink(people?: string) {
  const user = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(mocks.copy);
  render(
    <InviteDialog
      open
      onOpenChange={vi.fn()}
      spaceId="team"
      spaceName="Team"
    />,
  );
  if (people !== undefined) {
    const field = screen.getByLabelText("How many people can use it");
    await user.clear(field);
    if (people) await user.type(field, people);
  }
  await user.click(screen.getByRole("button", { name: "Copy invite link" }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.invite.mockResolvedValue({ url, expiresAt: "2026-12-22T12:00:00Z" });
  mocks.copy.mockResolvedValue();
});
afterEach(cleanup);

it("makes a link for that many people and copies it", async () => {
  await makeLink("4");
  expect(await screen.findByText(url)).toBeVisible();
  expect(mocks.invite).toHaveBeenCalledWith({ spaceId: "team", maxUses: 4 });
  expect(mocks.copy).toHaveBeenCalledWith(url);
  expect(screen.getByText(/Send it to up to 4 people/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();
});

// Safari does, once the click is too long ago.
it("leaves the link on screen when the browser won't copy it", async () => {
  mocks.copy.mockRejectedValue(new Error("not allowed"));
  await makeLink();
  expect(await screen.findByText(url)).toBeVisible();
  expect(screen.getByText(/Send it to one person/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
});

it("asks for a number it can use", async () => {
  await makeLink("");
  expect(
    await screen.findByText("Enter how many people it is for"),
  ).toBeVisible();
  expect(mocks.invite).not.toHaveBeenCalled();
});
