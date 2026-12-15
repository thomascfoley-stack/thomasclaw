"use client";

import { trpc } from "~/clients/trpc";

export interface SetupNotice {
  id: "ai-key" | "composio-key";
  tone: "error" | "warning";
  title: string;
  detail: string;
  href: string;
  action: string;
}

// What the account still needs before everything works. These used to be
// banners across the top of every page; the navigation's bell lists them.
export function useSetupNotices(): SetupNotice[] {
  const { data: status } = trpc.trustclaw.getStatus.useQuery();
  const { data: composio } = trpc.trustclaw.getComposioKeyStatus.useQuery(
    undefined,
    { refetchOnWindowFocus: "always" },
  );
  const { data: anthropic } = trpc.trustclaw.getAnthropicKeyStatus.useQuery(
    undefined,
    { refetchOnWindowFocus: "always" },
  );
  const { data: instanceData } = trpc.trustclaw.getInstance.useQuery();

  // No instance yet, or a re-run of setup in progress: the onboarding wizard
  // is on screen and asks for these itself.
  if (!status?.hasInstance || status.redoOnboarding) return [];

  const notices: SetupNotice[] = [];

  // Custom models carry their own key and company models need none. Claude
  // needs the user's (or the company's), and an agent still set to one of the
  // free models that are gone needs any. Wait for the instance so nobody sees
  // this flash.
  const model = instanceData?.instance?.anthropicModel;
  const missingKey =
    !!model &&
    (model.startsWith("house/") ||
      (!model.includes("/") &&
        !!anthropic &&
        !anthropic.hasKey &&
        !anthropic.companyKey));
  if (missingKey) {
    notices.push({
      id: "ai-key",
      tone: "error",
      title: "Add your AI key",
      detail:
        "Chat is off until you do. Usage bills to your own account, and you can use OpenAI, DeepSeek, Kimi, Gemini, Claude and others.",
      href: "/dashboard/settings?tab=models#ai-key",
      action: "Add key",
    });
  }

  if (composio && !composio.hasKey) {
    notices.push({
      id: "composio-key",
      tone: "warning",
      title: "No Composio API key",
      detail:
        "Tools and integrations are disabled until you add one. Stored encrypted; only this instance can read it.",
      href: "/dashboard/settings?tab=models#tools",
      action: "Add key",
    });
  }

  return notices;
}
