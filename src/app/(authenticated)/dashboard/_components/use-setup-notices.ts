"use client";

import { trpc, type RouterOutputs } from "~/clients/trpc";
import { useAutoRuns } from "./use-auto-runs";

export interface SetupNotice {
  id: "ai-key" | "composio-key" | "auto-runs" | "yearly";
  tone: "error" | "warning" | "info";
  title: string;
  detail: string;
  href: string;
  action: string;
  // Only for a notice that stays until the person has seen it.
  onDismiss?: () => void;
}

const MAX_TASKS_NAMED = 3;

type ClaudeKey = RouterOutputs["trustclaw"]["getAnthropicKeyStatus"];
type CustomModels = RouterOutputs["trustclaw"]["getCustomModels"]["models"];

// Whose key the model runs on. Company models need none of the user's. A
// custom model has its own, or for anthropic/ ids the Claude key. Claude takes
// the user's key, else the company's. An agent still set to one of the free
// models that are gone has none. Undefined until the answers are in, so nobody
// sees a notice flash.
function modelKey(
  model: string,
  claude: ClaudeKey | undefined,
  customModels: CustomModels | undefined,
): "own" | "company" | "none" | undefined {
  if (model.startsWith("house/")) return "none";
  if (model.startsWith("company/")) return "company";
  const claudeKey =
    claude && (claude.hasKey ? "own" : claude.companyKey ? "company" : "none");
  if (!model.includes("/")) return claudeKey;
  if (!customModels) return undefined;
  if (customModels.find((m) => m.modelId === model)?.hasKey) return "own";
  return model.startsWith("anthropic/") ? claudeKey : "none";
}

// What the account still needs before everything works, and what an older one
// runs without having been asked. These used to be banners across the top of
// every page; the navigation's bell lists them.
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
  const autoRuns = useAutoRuns(instanceData?.instance?.userId);

  // No instance yet, or a re-run of setup in progress: the onboarding wizard
  // is on screen and asks for these itself.
  if (!status?.hasInstance || status.redoOnboarding) return [];

  const notices: SetupNotice[] = [];
  const key = model && modelKey(model, anthropic, custom?.models);

  if (key === "none") {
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

  // Without a key nothing is spent, and on the company's it isn't theirs.
  if (key === "own" && autoRuns.names.length > 0) {
    const one = autoRuns.names.length === 1;
    const names = autoRuns.names.join(", ");
    notices.push({
      id: "auto-runs",
      tone: "info",
      title: one
        ? "This runs by itself on your AI key"
        : "These run by themselves on your AI key",
      detail: one
        ? `${names}. Turn it off if you don't want it.`
        : `${names}. Turn off any you don't want.`,
      href: "/dashboard/settings?tab=schedules#scheduled-tasks",
      action: "Choose what runs",
      onDismiss: () => autoRuns.dismiss(autoRuns.names),
    });
  }

  if (autoRuns.yearly.length > 0) {
    const one = autoRuns.yearly.length === 1;
    const named = autoRuns.yearly.slice(0, MAX_TASKS_NAMED);
    const more = autoRuns.yearly.length - named.length;
    const tasks = [
      ...named.map(({ name }) => `"${name}"`),
      ...(more > 0 ? [`${more} more`] : []),
    ].join(", ");
    notices.push({
      id: "yearly",
      tone: "info",
      title: one
        ? "This dated reminder comes back every year"
        : "These dated reminders come back every year",
      detail: one
        ? `${tasks}. Press "Only once" beside it if once is enough.`
        : `${tasks}. Press "Only once" beside any you need just once.`,
      href: "/dashboard/settings?tab=schedules#scheduled-tasks",
      action: "Open Schedules",
      onDismiss: () => autoRuns.dismiss(autoRuns.yearly.map(({ id }) => id)),
    });
  }

  return notices;
}
