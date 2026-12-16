"use client";

import { trpc, type RouterOutputs } from "~/clients/trpc";

export interface SetupNotice {
  id: "ai-key" | "composio-key";
  tone: "error" | "warning";
  title: string;
  detail: string;
  href: string;
  action: string;
}

type ClaudeKey = RouterOutputs["trustclaw"]["getAnthropicKeyStatus"];
type CustomModels = RouterOutputs["trustclaw"]["getCustomModels"]["models"];

// Company models need no key. A custom model has its own, or for anthropic/
// ids the Claude key. Claude needs the user's key or the company's. An agent
// still set to one of the free models that are gone needs any. False until the
// answers are in, so nobody sees the notice flash.
function lacksKey(
  model: string,
  claude: ClaudeKey | undefined,
  customModels: CustomModels | undefined,
): boolean {
  if (model.startsWith("house/")) return true;
  if (model.startsWith("company/")) return false;
  const noClaudeKey = !!claude && !claude.hasKey && !claude.companyKey;
  if (!model.includes("/")) return noClaudeKey;
  if (!customModels) return false;
  if (customModels.find((m) => m.modelId === model)?.hasKey) return false;
  return !model.startsWith("anthropic/") || noClaudeKey;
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
  const model = instanceData?.instance?.anthropicModel;
  const { data: custom } = trpc.trustclaw.getCustomModels.useQuery(undefined, {
    enabled: !!model?.includes("/"),
  });

  // No instance yet, or a re-run of setup in progress: the onboarding wizard
  // is on screen and asks for these itself.
  if (!status?.hasInstance || status.redoOnboarding) return [];

  const notices: SetupNotice[] = [];

  if (model && lacksKey(model, anthropic, custom?.models)) {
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
