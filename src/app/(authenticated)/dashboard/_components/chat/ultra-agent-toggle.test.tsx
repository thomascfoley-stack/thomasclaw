// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  status: { current: undefined as { hasKey: boolean } | undefined },
  company: { current: undefined as { member: boolean } | undefined },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    office: {
      spaces: {
        company: { useQuery: () => ({ data: mocks.company.current }) },
      },
    },
    trustclaw: {
      getHydraKeyStatus: {
        useQuery: () => ({ data: mocks.status.current }),
      },
    },
  },
}));

import { UltraAgentToggle } from "./ultra-agent-toggle";
import { useUltraAgentStore } from "./ultra-agent-store";

const toggle = () => screen.getByRole("button", { name: "Ultra Agent" });

beforeEach(() => {
  mocks.push.mockReset();
  mocks.status.current = undefined;
  mocks.company.current = { member: true };
  useUltraAgentStore.setState({ enabledFor: null });
});

afterEach(() => {
  cleanup();
});

describe("UltraAgentToggle", () => {
  it("shows only to staff, and not before that is known", () => {
    mocks.company.current = undefined;
    const { container, rerender } = render(
      <UltraAgentToggle conversationId="a" />,
    );
    expect(container).toBeEmptyDOMElement();

    mocks.company.current = { member: false };
    rerender(<UltraAgentToggle conversationId="a" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks for a key and stays off when there is none", async () => {
    const user = userEvent.setup();
    mocks.status.current = { hasKey: false };
    render(<UltraAgentToggle conversationId="a" />);

    await user.click(toggle());

    expect(screen.getByText("Add your HydraDB API key")).toBeInTheDocument();
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();

    await user.click(screen.getByRole("button", { name: "Add key" }));
    expect(mocks.push).toHaveBeenCalledWith(
      "/dashboard/settings?tab=models#hydradb-key",
    );
  });

  it("stays off while the key status has not loaded", async () => {
    const user = userEvent.setup();
    render(<UltraAgentToggle conversationId="a" />);

    await user.click(toggle());

    expect(screen.getByText("Add your HydraDB API key")).toBeInTheDocument();
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });

  it("turns on with a key, and off again", async () => {
    const user = userEvent.setup();
    mocks.status.current = { hasKey: true };
    render(<UltraAgentToggle conversationId="a" />);

    await user.click(toggle());
    expect(useUltraAgentStore.getState().enabledFor).toBe("a");
    expect(toggle()).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Add your HydraDB API key")).toBeNull();

    await user.click(toggle());
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });

  it("turns off when another conversation is on screen", () => {
    useUltraAgentStore.setState({ enabledFor: "a" });
    render(<UltraAgentToggle conversationId="b" />);
    expect(useUltraAgentStore.getState().enabledFor).toBeNull();
  });
});
