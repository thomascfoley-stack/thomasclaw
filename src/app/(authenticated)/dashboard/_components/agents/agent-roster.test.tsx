// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";
import { AgentRoster } from "./agent-roster";

type Conversation =
  RouterOutputs["trustclaw"]["getConversations"]["conversations"][number];

const mocks = vi.hoisted(() => ({
  reorder: vi.fn(),
  setData: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({
      trustclaw: {
        getConversations: {
          setData: mocks.setData,
          invalidate: mocks.invalidate,
        },
        getInstance: { invalidate: vi.fn() },
      },
    }),
    trustclaw: {
      reorderAgents: {
        useMutation: () => ({ mutateAsync: mocks.reorder, isPending: false }),
      },
      openQuickChat: {
        useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
      },
    },
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  trpcToastOnError: vi.fn(),
}));
vi.mock("./needs-you-sheet", () => ({ NeedsYouSheet: () => null }));
vi.mock("./team-sheet", () => ({ TeamSheet: () => null }));
vi.mock("./agent-form-dialog", () => ({ AgentFormDialog: () => null }));
vi.mock("../new-group-dialog", () => ({ NewGroupDialog: () => null }));
vi.mock("./deleted-agents-sheet", () => ({ DeletedAgentsSheet: () => null }));

function agent(
  id: string,
  title: string,
  agentOrder: number | null,
): Conversation {
  return {
    id,
    title,
    lastMessageAt: new Date("2026-11-10T12:00:00Z"),
    activeRunStartedAt: null,
    personalityId: null,
    memoryBucket: null,
    memberIds: [],
    kind: "chat",
    isAgent: true,
    isQuick: false,
    agentRole: null,
    agentColor: "amber",
    agentShape: null,
    agentInstructions: null,
    agentOrder,
    openFlags: 0,
    preview: "",
    heartbeat: false,
    heartbeatExpression: null,
  };
}

function names(): string[] {
  return screen
    .getAllByRole("button", { name: /^(Lena|Jim|Ada|Zed)/ })
    .map((row) => (/^(Lena|Jim|Ada|Zed)/.exec(row.textContent))?.[0] ?? "");
}

const onOpen = vi.fn();

function renderRoster(conversations: Conversation[]) {
  return render(
    <AgentRoster
      conversations={conversations}
      activeId={null}
      deletedAgents={0}
      isRunning={() => false}
      onOpen={onOpen}
    />,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.reorder.mockResolvedValue({ order: [] });
  mocks.invalidate.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe("AgentRoster order", () => {
  it("shows agents in the order the user saved, new ones after by name", () => {
    renderRoster([
      agent("z", "Zed", null),
      agent("l", "Lena", 1),
      agent("a", "Ada", null),
      agent("j", "Jim", 0),
    ]);

    expect(names()).toEqual(["Jim", "Lena", "Ada", "Zed"]);
  });

  it("moves an agent down with Alt+ArrowDown and saves the new order", () => {
    renderRoster([agent("j", "Jim", 0), agent("l", "Lena", 1)]);

    fireEvent.keyDown(screen.getByRole("button", { name: /^Jim/ }), {
      key: "ArrowDown",
      altKey: true,
    });

    expect(mocks.reorder).toHaveBeenCalledWith({ ids: ["l", "j"] });
    expect(names()).toEqual(["Lena", "Jim"]);
  });

  it("does nothing at the end of the list", () => {
    renderRoster([agent("j", "Jim", 0), agent("l", "Lena", 1)]);

    fireEvent.keyDown(screen.getByRole("button", { name: /^Lena/ }), {
      key: "ArrowDown",
      altKey: true,
    });

    expect(mocks.reorder).not.toHaveBeenCalled();
  });

  it("opens an agent on click", () => {
    renderRoster([agent("j", "Jim", 0)]);

    fireEvent.click(screen.getByRole("button", { name: /^Jim/ }));

    expect(onOpen).toHaveBeenCalledWith("j");
  });
});
