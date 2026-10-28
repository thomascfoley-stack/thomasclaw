// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SortingConsentView } from "~/server/assistant/brief/sorting-consent.schema";
import { InboxSortingCard } from "./inbox-sorting-card";

const mocks = vi.hoisted(() => ({
  consentQuery: vi.fn(),
  grant: vi.fn(),
  revoke: vi.fn(),
  invalidate: vi.fn(),
}));

vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      assistant: {
        brief: { getSortingConsent: { invalidate: mocks.invalidate } },
      },
    }),
    assistant: {
      brief: {
        getSortingConsent: { useQuery: mocks.consentQuery },
        grantSortingConsent: {
          useMutation: () => ({ mutateAsync: mocks.grant, isPending: false }),
        },
        revokeSortingConsent: {
          useMutation: () => ({ mutateAsync: mocks.revoke, isPending: false }),
        },
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));

function consent(overrides: Partial<SortingConsentView> = {}) {
  mocks.consentQuery.mockReturnValue({
    isLoading: false,
    error: null,
    data: {
      currentModel: "house/kimi-k3",
      granted: null,
      active: false,
      ...overrides,
    },
    refetch: vi.fn(),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.grant.mockResolvedValue({});
  mocks.revoke.mockResolvedValue({});
});
afterEach(cleanup);

describe("InboxSortingCard", () => {
  it("names what is sent and to which model, and grants only after the checkbox", async () => {
    consent();
    render(<InboxSortingCard />);
    expect(screen.getByText(/Gmail’s short snippet/)).toBeInTheDocument();
    expect(screen.getByText("house/kimi-k3")).toBeInTheDocument();
    const allow = screen.getByRole("button", { name: "Allow for this model" });
    expect(allow).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(allow);
    await waitFor(() =>
      expect(mocks.grant).toHaveBeenCalledWith({
        model: "house/kimi-k3",
        agree: true,
      }),
    );
  });

  it("re-asks after a model change and can be turned off when active", () => {
    consent({
      granted: { at: "2026-10-27T10:00:00.000Z", model: "claude-sonnet-5-5" },
    });
    const { rerender } = render(<InboxSortingCard />);
    expect(
      screen.getByText("Your selected model changed. Review this again."),
    ).toBeInTheDocument();
    consent({
      granted: { at: "2026-10-27T10:00:00.000Z", model: "house/kimi-k3" },
      active: true,
    });
    rerender(<InboxSortingCard />);
    expect(screen.getByText("Sorting with house/kimi-k3.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    expect(mocks.revoke).toHaveBeenCalledTimes(1);
  });
});
