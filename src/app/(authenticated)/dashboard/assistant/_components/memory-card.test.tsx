// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecallMemoriesOutput } from "~/server/assistant/memory/memory.schema";
import { MemoryCard } from "./memory-card";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  recall: vi.fn(),
  correct: vi.fn(),
  forget: vi.fn(),
  recallState: {
    isPending: false,
    data: undefined as RecallMemoriesOutput | undefined,
  },
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    assistant: {
      saveMemory: {
        useMutation: () => ({ mutateAsync: mocks.save, isPending: false }),
      },
      recallMemories: {
        useMutation: () => ({
          mutateAsync: mocks.recall,
          ...mocks.recallState,
        }),
      },
      correctMemory: {
        useMutation: () => ({ mutateAsync: mocks.correct, isPending: false }),
      },
      forgetMemory: {
        useMutation: () => ({ mutateAsync: mocks.forget, isPending: false }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
  showSuccessToast: vi.fn(),
  showInfoToast: vi.fn(),
}));

function recalled(): RecallMemoriesOutput {
  return {
    query: "Tuesday",
    recalledAt: "2026-10-21T18:00:00.000Z",
    unbound: 1,
    items: [
      {
        id: "mem_one",
        text: "<img src=x onerror=alert(1)> Sam prefers Tuesday calls",
        bucket: "general",
        relevance: 0.9,
        provenance: {
          origin: "assistant",
          source: "assistant_page",
          authorizedBy: "user_a",
          authorizedAt: "2026-10-21T10:00:00.000Z",
          correctedAt: null,
        },
        tainted: true,
      },
      {
        id: "mem_two",
        text: "Legacy note",
        bucket: "general",
        relevance: 0.4,
        provenance: null,
        tainted: true,
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.recallState.isPending = false;
  mocks.recallState.data = undefined;
  const verification = {
    status: "verified",
    present: true,
    staleHits: 0,
    notice: null,
  };
  mocks.save.mockResolvedValue({ item: { id: "mem_new" }, verification });
  mocks.recall.mockResolvedValue(recalled());
  mocks.correct.mockResolvedValue({ item: { id: "mem_one" }, verification });
  mocks.forget.mockResolvedValue({
    id: "mem_one",
    forgotten: true,
    verification: {
      status: "gone",
      residualHits: 0,
      residualRelations: 0,
      notice: null,
    },
  });
});
afterEach(cleanup);

describe("MemoryCard", () => {
  it("saves and recalls only on explicit submit", async () => {
    render(<MemoryCard />);
    expect(mocks.recall).not.toHaveBeenCalled();
    const saveButton = screen.getByRole("button", { name: "Save to memory" });
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Remember"), {
      target: { value: "Sam likes tea" },
    });
    fireEvent.click(saveButton);
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({ text: "Sam likes tea" }),
    );
    fireEvent.change(screen.getByLabelText("Recall"), {
      target: { value: "tea" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Recall" }));
    await waitFor(() =>
      expect(mocks.recall).toHaveBeenCalledWith({ query: "tea", limit: 5 }),
    );
  });

  it("shows provenance honestly and escapes memory text", () => {
    mocks.recallState.data = recalled();
    const { container } = render(<MemoryCard />);
    const list = screen.getByRole("region", { name: "Recalled memories" });
    expect(within(list).getByText(/Saved by you here/)).toBeInTheDocument();
    expect(within(list).getByText("Provenance unknown")).toBeInTheDocument();
    expect(
      within(list).getByText(/1 hit without an id left out/),
    ).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(
      within(list).getByText(/Sam prefers Tuesday calls/),
    ).toBeInTheDocument();
  });

  it("binds correct and forget to the exact item id and re-runs the same recall afterwards", async () => {
    mocks.recallState.data = recalled();
    render(<MemoryCard />);
    fireEvent.click(
      screen.getByRole("button", { name: "Correct memory mem_one" }),
    );
    const editor = screen.getByLabelText("Corrected text");
    fireEvent.change(editor, {
      target: { value: "Sam prefers Thursday calls" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Replace this memory" }),
    );
    await waitFor(() =>
      expect(mocks.correct).toHaveBeenCalledWith({
        id: "mem_one",
        text: "Sam prefers Thursday calls",
        previousText: "<img src=x onerror=alert(1)> Sam prefers Tuesday calls",
        confirm: true,
      }),
    );
    await waitFor(() =>
      expect(mocks.recall).toHaveBeenCalledWith({ query: "Tuesday", limit: 5 }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Forget memory mem_two" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Forget" }));
    await waitFor(() =>
      expect(mocks.forget).toHaveBeenCalledWith({
        id: "mem_two",
        text: "Legacy note",
        confirm: true,
      }),
    );
    expect(mocks.forget).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mocks.recall).toHaveBeenCalledTimes(2));
  });
});
