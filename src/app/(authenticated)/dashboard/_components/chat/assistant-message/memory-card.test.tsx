// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  buckets: vi.fn<() => object>(),
  // What is in memory, by id.
  memory: new Map<string, string>(),
}));
vi.mock("~/clients/trpc", () => {
  const mutation = <T,>(mutateAsync: (input: T) => Promise<object>) => ({
    useMutation: () => ({ mutateAsync }),
  });
  return {
    trpc: {
      useUtils: () => ({
        trustclaw: { getMemories: { invalidate: () => Promise.resolve() } },
      }),
      trustclaw: {
        getBuckets: { useQuery: mocks.buckets },
        deleteMemory: mutation(({ id }: { id: string }) =>
          Promise.resolve({ deleted: mocks.memory.delete(id) }),
        ),
        saveMemory: mutation((input: { content: string; id?: string }) => {
          const id = input.id ?? `new-${mocks.memory.size}`;
          mocks.memory.set(id, input.content);
          return Promise.resolve({ id });
        }),
      },
    },
  };
});

import { MemoryCard } from "./memory-card";

afterEach(cleanup);

const card = (bucket: string) =>
  renderToStaticMarkup(
    <MemoryCard
      items={[
        { id: "1", action: "saved", bucket, content: "יום שלישי (10:00)" },
      ]}
      onOpenDetails={vi.fn()}
    />,
  );

it("calls a bucket what the person called it", () => {
  mocks.buckets.mockReturnValue({
    data: { buckets: [{ slug: "bucket-1a2b3c", label: "משפחה" }] },
  });
  expect(card("bucket-1a2b3c")).toContain(">משפחה<");
  expect(card("bucket-1a2b3c")).not.toContain("bucket-1a2b3c");
  // Deleted since.
  expect(card("trips")).toContain(">trips<");
});

it("doesn't show the inner name while it looks for the other", () => {
  mocks.buckets.mockReturnValue({ isLoading: true });
  expect(card("bucket-1a2b3c")).not.toContain("bucket-1a2b3c");
});

it("reads Hebrew and Arabic from the right", () => {
  mocks.buckets.mockReturnValue({});
  expect(card("general")).toMatch(/<p dir="auto"[^>]*>יום שלישי/);
});

// The chat keeps the ids from when it was saved, also after Forget and Undo.
const open = (...ids: string[]) => {
  cleanup();
  render(
    <MemoryCard
      items={ids.map((id) => ({
        id,
        action: "saved",
        bucket: `bucket-${id}`,
        content: "The code is OSPREY",
      }))}
      onOpenDetails={vi.fn()}
    />,
  );
};
const press = (name: string) =>
  userEvent.click(screen.getByRole("button", { name }));

it("can forget again what Undo put back, after the chat is opened again", async () => {
  mocks.buckets.mockReturnValue({});
  for (const id of ["1", "2"]) mocks.memory.set(id, "The code is OSPREY");
  open("1", "2");
  await press("Forget");
  expect(screen.getByText("Forgotten")).toBeVisible();
  expect(mocks.memory.size).toBe(0);
  await press("Undo");
  expect([...mocks.memory.keys()]).toEqual(["1", "2"]);

  open("1", "2");
  await press("Forget");
  expect(screen.getByText("Forgotten")).toBeVisible();
  expect(mocks.memory.size).toBe(0);
});

it("doesn't say it forgot something when there was nothing under that id", async () => {
  mocks.buckets.mockReturnValue({});
  open("gone");
  await press("Forget");
  expect(screen.queryByText("Forgotten")).toBeNull();
  expect(screen.getByRole("link", { name: "Manage in memory" })).toBeVisible();
});
