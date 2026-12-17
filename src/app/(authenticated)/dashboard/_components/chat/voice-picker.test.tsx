// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted((): { NEXT_PUBLIC_LIVEKIT_URL?: string } => ({}));
vi.mock("~/env-public", () => ({ env }));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    trustclaw: {
      getVoiceKeyStatus: {
        useQuery: () => ({
          data: { voiceId: "ash", voices: [{ id: "ash", label: "Ash" }] },
        }),
      },
      setVoiceId: { useMutation: () => ({ isPending: false }) },
    },
  },
}));

import { VoicePicker } from "./voice-picker";

afterEach(() => {
  cleanup();
  delete env.NEXT_PUBLIC_LIVEKIT_URL;
});

const open = async () => {
  render(<VoicePicker />);
  await userEvent.click(
    screen.getByRole("button", { name: "Choose assistant voice" }),
  );
};

describe("VoicePicker", () => {
  it("doesn't mention live calls on a site without them", async () => {
    await open();
    expect(
      screen.getByText("Read-aloud uses its closest Smallest.ai match."),
    ).toBeInTheDocument();
  });

  it("says what live calls use where they exist", async () => {
    env.NEXT_PUBLIC_LIVEKIT_URL = "wss://example.livekit.cloud";
    await open();
    expect(screen.getByText(/Live calls use it directly\./)).toBeInTheDocument();
  });
});
