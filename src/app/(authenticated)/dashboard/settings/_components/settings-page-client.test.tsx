// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  hydraOn: false,
  tab: "memory",
  instance: { id: "ann" } as { id: string } | null,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams({ tab: mocks.tab }),
}));
vi.mock("../../_components/use-hydra-on", () => ({
  useHydraOn: () => mocks.hydraOn,
}));
vi.mock("./settings-nav", () => ({ SettingsNav: () => null }));
vi.mock("./settings-overview", () => ({ SettingsOverview: () => null }));
vi.mock("./settings-section", () => ({
  SettingsSection: ({ id }: { id: string }) => <section>{id}</section>,
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getInstance: {
        useQuery: () => ({ data: { instance: mocks.instance }, error: null }),
      },
    },
  },
}));

import { SettingsPageClient } from "./settings-page-client";

afterEach(cleanup);

describe("the memory tab", () => {
  it("offers connected apps only where they can be used", () => {
    for (const hydraOn of [false, true]) {
      mocks.hydraOn = hydraOn;
      render(<SettingsPageClient />);
      expect(screen.getByText("knowledge-sources")).toBeInTheDocument();
      expect(screen.queryAllByText("connected-sources")).toHaveLength(
        hydraOn ? 1 : 0,
      );
      cleanup();
    }
  });
});

it("offers to sign out the other devices right after how you sign in", () => {
  mocks.tab = "account";
  render(<SettingsPageClient />);
  expect(screen.getByText("sign-in").nextElementSibling).toHaveTextContent(
    "sign-out-elsewhere",
  );
});

it("shows how somebody signs in also without an agent", () => {
  mocks.instance = null;
  for (const tab of ["account", "models"]) {
    mocks.tab = tab;
    render(<SettingsPageClient />);
    expect(screen.getByText("Set one up")).toBeInTheDocument();
    expect(screen.getByText("sign-in")).toBeInTheDocument();
    expect(screen.getByText("sign-out-elsewhere")).toBeInTheDocument();
    expect(screen.queryByText("danger-zone")).toBeNull();
    cleanup();
  }
});
