// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted((): { NEXT_PUBLIC_LIVEKIT_URL?: string } => ({}));
vi.mock("~/env-public", () => ({ env }));
vi.mock("~/clients/trpc", () => {
  const useMutation = () => ({ isPending: false });
  return {
    trpc: {
      useUtils: () => ({}),
      trustclaw: {
        getVoiceKeyStatus: {
          useQuery: () => ({
            data: { hasKey: false, voiceId: "ash", voices: [] },
            isLoading: false,
            error: null,
          }),
        },
        setVoiceApiKey: { useMutation },
        clearVoiceApiKey: { useMutation },
        setVoiceId: { useMutation },
      },
    },
  };
});

import { VoiceSettings } from "./voice-settings";

afterEach(() => {
  cleanup();
  delete env.NEXT_PUBLIC_LIVEKIT_URL;
});

describe("VoiceSettings", () => {
  it("mentions live calls only on a site that has them", () => {
    const { container, unmount } = render(<VoiceSettings />);
    expect(container).toHaveTextContent(
      "Choose how your assistant sounds when it reads replies aloud.",
    );
    expect(container).not.toHaveTextContent(/live calls/i);
    unmount();

    env.NEXT_PUBLIC_LIVEKIT_URL = "wss://example.livekit.cloud";
    const live = render(<VoiceSettings />).container;
    expect(live).toHaveTextContent(
      "Choose how your assistant sounds on live calls and when it reads replies aloud.",
    );
    expect(live).toHaveTextContent("Live calls use this voice as is.");
  });
});
