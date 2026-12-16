// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "~/components/ui/tooltip";

const memory = {
  id: "1",
  content: "Globex renews in March",
  category: "general",
  createdAt: new Date("2026-03-04T05:06:07Z"),
};
const many = Array.from({ length: 40 }, (_, i) => ({
  ...memory,
  id: `${i}`,
  content: `Globex, note ${i}, אני מעדיף פגישות (10:00)`,
}));
const none = { mutateAsync: vi.fn(), invalidate: vi.fn(), isPending: false };

vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    trustclaw: {
      getStatus: { useQuery: () => ({ data: { hydraConfigured: false } }) },
      getBuckets: { useQuery: () => ({ data: { buckets: [] } }) },
      deleteMemory: { useMutation: () => none },
      getMemories: {
        useInfiniteQuery: ({ query }: { query?: string }) => {
          const items = query === "everywhere" ? many : query ? [] : [memory];
          return { data: { pages: [{ items, total: query ? null : 1 }] } };
        },
      },
    },
  },
}));
vi.mock("~/components/core/share-to-company-button", () => ({
  ShareToCompanyButton: () => null,
}));

import { MemoryList } from "./memory-list";

afterEach(cleanup);

it("says what a search didn't find, and goes back to the list", async () => {
  const user = userEvent.setup();
  render(
    <TooltipProvider>
      <MemoryList />
    </TooltipProvider>,
  );
  expect(screen.getByText("Globex renews in March")).toBeInTheDocument();

  const search = screen.getByRole("searchbox", { name: "Search memories" });
  await user.type(search, "lig");
  expect(
    await screen.findByText('Nothing found for "lig"'),
  ).toBeInTheDocument();
  expect(screen.getByText(/from its fourth letter/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByText("Globex renews in March")).toBeInTheDocument();
  expect(search).toHaveValue("");
});

it("says when a search found more than it shows", async () => {
  render(
    <TooltipProvider>
      <MemoryList />
    </TooltipProvider>,
  );
  await userEvent.type(
    screen.getByRole("searchbox", { name: "Search memories" }),
    "everywhere",
  );
  expect(
    await screen.findByText(
      "The 40 best matches. Add a word to be more exact.",
    ),
  ).toBeInTheDocument();
  // Hebrew and Arabic are read from the right.
  expect(screen.getByText(/note 0,/)).toHaveAttribute("dir", "auto");
  // Safari leaves it on the left in a list otherwise.
  expect(screen.getByText(/note 0,/)).toHaveClass("text-start");
});
