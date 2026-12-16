// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hydraOn: false }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("tab=memory"),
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
        useQuery: () => ({ data: { instance: { id: "ann" } }, error: null }),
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
