// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

type Status = {
  claudeCode: { connected: boolean };
  codex: { connected: boolean };
};
const mocks = vi.hoisted(() => ({
  status: { current: undefined as Status | undefined },
}));

vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getHarnessConnections: {
        useQuery: () => ({ data: mocks.status.current }),
      },
    },
  },
}));

import { UltraAgentNote } from "./ultra-agent-note";

afterEach(() => {
  cleanup();
  mocks.status.current = undefined;
});

describe("UltraAgentNote", () => {
  it("links to the connect card when nothing is connected", () => {
    mocks.status.current = {
      claudeCode: { connected: false },
      codex: { connected: false },
    };
    render(<UltraAgentNote />);
    expect(
      screen.getByRole("link", { name: "Connect Claude Code or Codex" }),
    ).toHaveAttribute(
      "href",
      "/dashboard/settings?tab=models#coding-subscriptions",
    );
  });

  it("names what is connected", () => {
    mocks.status.current = {
      claudeCode: { connected: false },
      codex: { connected: true },
    };
    render(<UltraAgentNote />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Connected for when they are: Codex.",
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing about connections until they load", () => {
    render(<UltraAgentNote />);
    expect(screen.getByRole("status")).toHaveTextContent(/normal agent\.$/);
  });
});
