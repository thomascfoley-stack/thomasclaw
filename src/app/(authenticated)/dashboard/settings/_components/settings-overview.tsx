"use client";

import { trpc } from "~/clients/trpc";
import { memoryFill } from "./memory-fill";
import {
  SettingsOverviewItem,
  type OverviewTone,
} from "./settings-overview-item";
import type { SettingsTabId } from "./settings-tabs";

const AUTO_PAUSE_THRESHOLD = 3;

interface OverviewEntry {
  label: string;
  value: string;
  tone: OverviewTone;
  tab: SettingsTabId;
  anchor: string;
  loading: boolean;
}

export function SettingsOverview({
  currentModel,
  telegramConfigured,
  telegramLinked,
  onNavigate,
}: {
  currentModel: string;
  telegramConfigured: boolean;
  telegramLinked: boolean;
  onNavigate: (tab: SettingsTabId, anchor: string) => void;
}) {
  const claudeKey = trpc.trustclaw.getAnthropicKeyStatus.useQuery();
  const composio = trpc.trustclaw.getComposioKeyStatus.useQuery();
  const claudeModels = trpc.trustclaw.getClaudeModels.useQuery();
  const companyModels = trpc.trustclaw.getCompanyModels.useQuery();
  const customModels = trpc.trustclaw.getCustomModels.useQuery();
  const cron = trpc.trustclaw.getCronJobs.useInfiniteQuery(
    { limit: 20 },
    { getNextPageParam: (lastPage) => lastPage.nextCursor },
  );
  const knowledge = trpc.trustclaw.getKnowledgeSources.useQuery();
  const memories = trpc.trustclaw.getMemories.useInfiniteQuery(
    { limit: 50 },
    { getNextPageParam: (lastPage) => lastPage.nextCursor },
  );

  const modelLabel =
    [
      ...(claudeModels.data?.models ?? []),
      ...(companyModels.data?.models ?? []),
    ].find((m) => m.value === currentModel)?.label ??
    customModels.data?.models.find((m) => m.modelId === currentModel)?.label ??
    currentModel;
  // Still set to one of the free models that are gone.
  const modelGone = currentModel.startsWith("house/");
  const modelListsLoading =
    claudeModels.isLoading || companyModels.isLoading || customModels.isLoading;

  const jobs = cron.data?.pages.flatMap((page) => page.items) ?? [];
  const taskTotal = cron.data?.pages[0]?.total ?? jobs.length;
  const failing = jobs.filter((job) =>
    job.enabled
      ? !!job.lastError
      : job.consecutiveFailures >= AUTO_PAUSE_THRESHOLD,
  ).length;
  const paused = jobs.filter(
    (job) => !job.enabled && job.consecutiveFailures < AUTO_PAUSE_THRESHOLD,
  ).length;

  const sourceCount = knowledge.data?.total ?? 0;
  const failedSources = knowledge.data?.failed ?? 0;

  const memoryUsage = trpc.trustclaw.getMemoryUsage.useQuery();
  const memoryFull =
    !!memoryUsage.data && memoryFill(memoryUsage.data).warning !== null;
  const memoryPage = memories.data?.pages[0];
  const memoryCount = memoryPage?.total ?? memoryPage?.items.length ?? 0;

  const unknown = "Couldn't check";

  const entries: OverviewEntry[] = [
    {
      label: "Model",
      value: modelGone ? "Pick one" : modelLabel,
      tone: modelGone ? "attention" : "good",
      tab: "models",
      anchor: "model",
      loading: modelListsLoading,
    },
    {
      label: "Claude key",
      value: claudeKey.error
        ? unknown
        : claudeKey.data?.hasKey
          ? "Your own key"
          : claudeKey.data?.companyKey
            ? `${claudeKey.data.companyKey} key`
            : "Not set",
      tone: claudeKey.error
        ? "attention"
        : claudeKey.data?.hasKey || claudeKey.data?.companyKey
          ? "good"
          : currentModel.startsWith("claude-")
            ? "attention"
            : "neutral",
      tab: "models",
      anchor: "ai-key",
      loading: claudeKey.isLoading,
    },
    {
      label: "Tools",
      value: composio.error
        ? unknown
        : composio.data?.byoKey
          ? "Your own key"
          : composio.data?.shared
            ? "On, shared key"
            : "Off, key needed",
      tone:
        !composio.error && (composio.data?.byoKey || composio.data?.shared)
          ? "good"
          : "attention",
      tab: "models",
      anchor: "tools",
      loading: composio.isLoading,
    },
    {
      label: "Telegram",
      value: !telegramConfigured
        ? "Not available"
        : telegramLinked
          ? "Linked"
          : "Not linked",
      tone: telegramLinked ? "good" : "neutral",
      tab: "schedules",
      anchor: "telegram",
      loading: false,
    },
    {
      label: "Scheduled tasks",
      value: cron.error
        ? unknown
        : taskTotal === 0
          ? "None yet"
          : failing > 0
            ? `${taskTotal} · ${failing} failing`
            : paused > 0
              ? `${taskTotal} · ${paused} paused`
              : `${taskTotal} running`,
      tone:
        cron.error || failing > 0
          ? "attention"
          : taskTotal === 0 || paused > 0
            ? "neutral"
            : "good",
      tab: "schedules",
      anchor: "scheduled-tasks",
      loading: cron.isLoading,
    },
    {
      label: "Knowledge",
      value: knowledge.error
        ? unknown
        : sourceCount === 0
          ? "No sources yet"
          : failedSources > 0
            ? `${sourceCount} · ${failedSources} failed`
            : `${sourceCount} ${sourceCount === 1 ? "source" : "sources"}`,
      tone:
        knowledge.error || failedSources > 0
          ? "attention"
          : sourceCount === 0
            ? "neutral"
            : "good",
      tab: "memory",
      anchor: "knowledge-sources",
      loading: knowledge.isLoading,
    },
    {
      label: "Memory",
      value: memories.error
        ? unknown
        : memoryFull
          ? "Almost full"
          : memoryCount === 0
            ? "Nothing saved yet"
            : `${memoryCount.toLocaleString()} ${memoryCount === 1 ? "memory" : "memories"}`,
      tone:
        memories.error || memoryFull
          ? "attention"
          : memoryCount === 0
            ? "neutral"
            : "good",
      tab: "memory",
      anchor: "memory",
      loading: memories.isLoading,
    },
  ];

  return (
    <ul
      aria-label="Status at a glance"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
    >
      {entries.map((entry) => (
        <SettingsOverviewItem
          key={entry.label}
          {...entry}
          onNavigate={onNavigate}
        />
      ))}
    </ul>
  );
}
