"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { trpc } from "~/clients/trpc";
import Link from "next/link";
import { ErrorDisplay } from "~/components/core/error-display";
import { useHydrated } from "~/components/core/use-hydrated";
import { useHydraOn } from "../../_components/use-hydra-on";
import { ModelSettings } from "./model-settings";
import { ComposioApiKeySettings } from "./composio-api-key-settings";
import { AnthropicApiKeySettings } from "./anthropic-api-key-settings";
import { ConnectProviderSettings } from "./connect-provider-settings";
import { HydraApiKeySettings } from "./hydra-api-key-settings";
import { MacAppSettings } from "./mac-app-settings";
import { CodingSubscriptionsSettings } from "./coding-subscriptions-settings";
import { VoiceSettings } from "./voice-settings";
import { TelegramSettings } from "./telegram-settings";
import { TimezoneSettings } from "./timezone-settings";
import { RerunSetup } from "./rerun-setup";
import { DangerZone } from "./danger-zone";
import { SignInSettings } from "./sign-in-settings";
import { SignOutElsewhere } from "./sign-out-elsewhere";
import { SettingsPageSkeleton } from "./settings-page.skeleton";
import { SettingsNav } from "./settings-nav";
import { SettingsOverview } from "./settings-overview";
import { SettingsSection } from "./settings-section";
import {
  SETTINGS_TABS,
  parseSettingsTab,
  settingsHref,
  type SettingsTabId,
} from "./settings-tabs";
import { CustomModelsSettingsSkeleton } from "./custom-models-settings.skeleton";
import { McpServersSettingsSkeleton } from "./mcp-servers-settings.skeleton";
import { PersonalitySettingsSkeleton } from "./personality-settings.skeleton";
import { SkillsSettingsSkeleton } from "./skills-settings.skeleton";
import { CronJobsSettingsSkeleton } from "./cron-jobs-settings.skeleton";
import { KnowledgeBucketsSettingsSkeleton } from "./knowledge-buckets-settings.skeleton";
import { MemorySettingsSkeleton } from "./memory-settings.skeleton";
import { KnowledgeSourcesSettingsSkeleton } from "./knowledge-sources-settings.skeleton";

const CustomModelsSettings = dynamic(
  () => import("./custom-models-settings").then((m) => m.CustomModelsSettings),
  { loading: () => <CustomModelsSettingsSkeleton /> },
);
const McpServersSettings = dynamic(
  () => import("./mcp-servers-settings").then((m) => m.McpServersSettings),
  { loading: () => <McpServersSettingsSkeleton /> },
);
const PersonalitySettings = dynamic(
  () => import("./personality-settings").then((m) => m.PersonalitySettings),
  { loading: () => <PersonalitySettingsSkeleton /> },
);
const SkillsSettings = dynamic(
  () => import("./skills-settings").then((m) => m.SkillsSettings),
  { loading: () => <SkillsSettingsSkeleton /> },
);
const CronJobsSettings = dynamic(
  () => import("./cron-jobs-settings").then((m) => m.CronJobsSettings),
  { loading: () => <CronJobsSettingsSkeleton /> },
);
const KnowledgeBucketsSettings = dynamic(
  () =>
    import("./knowledge-buckets-settings").then(
      (m) => m.KnowledgeBucketsSettings,
    ),
  { loading: () => <KnowledgeBucketsSettingsSkeleton /> },
);
const KnowledgeSourcesSettings = dynamic(
  () =>
    import("./knowledge-sources-settings").then(
      (m) => m.KnowledgeSourcesSettings,
    ),
  { loading: () => <KnowledgeSourcesSettingsSkeleton /> },
);
const ConnectedSourcesSettings = dynamic(
  () =>
    import("./sources/connected-sources-settings").then(
      (m) => m.ConnectedSourcesSettings,
    ),
  { loading: () => null },
);
const MemorySettings = dynamic(
  () => import("./memory-settings").then((m) => m.MemorySettings),
  { loading: () => <MemorySettingsSkeleton /> },
);

export function SettingsPageClient() {
  const hydrated = useHydrated();
  const {
    data,
    isLoading: loadingInstance,
    error,
    refetch,
  } = trpc.trustclaw.getInstance.useQuery();
  const isLoading = loadingInstance || !hydrated;
  const instance = data?.instance ?? null;
  const hydraOn = useHydraOn();

  const tab = parseSettingsTab(useSearchParams().get("tab"));
  const [target, setTarget] = useState<{
    tab: SettingsTabId;
    anchor: string;
  } | null>(null);

  const go = useCallback((next: SettingsTabId, anchor?: string) => {
    window.history.replaceState(null, "", settingsHref(next, anchor));
    setTarget(anchor ? { tab: next, anchor } : null);
  }, []);

  useEffect(() => {
    if (target?.tab !== tab) return;
    document
      .getElementById(target.anchor)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTarget(null);
  }, [target, tab]);

  // A link to one section ("...?tab=models#ai-key"): the browser looks for it
  // before the settings have loaded, so go there once they have.
  useEffect(() => {
    if (isLoading) return;
    const anchor = window.location.hash.slice(1);
    if (anchor) document.getElementById(anchor)?.scrollIntoView();
  }, [isLoading]);

  if (isLoading) {
    return <SettingsPageSkeleton />;
  }

  if (error) {
    return (
      <ErrorDisplay
        message={error.message}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  // About the person, not their agent.
  const signIn = (
    <>
      <SettingsSection id="sign-in">
        <SignInSettings />
      </SettingsSection>
      <SettingsSection id="sign-out-elsewhere">
        <SignOutElsewhere />
      </SettingsSection>
    </>
  );

  if (!instance) {
    return (
      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 md:p-6">
        <div className="text-center">
          <p className="text-muted-foreground">
            You don&apos;t have an agent yet.
          </p>
          <Link
            href="/dashboard"
            className="text-primary mt-2 inline-flex min-h-11 items-center hover:underline"
          >
            Set one up
          </Link>
        </div>
        {signIn}
      </div>
    );
  }

  const activeTab = SETTINGS_TABS.find((t) => t.id === tab) ?? SETTINGS_TABS[0];

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-8">
      <div className="space-y-1">
        <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-3xl">
          Settings
        </h1>
        <p className="text-muted-foreground text-sm">
          Everything about your agent in one place. Tap a status below to jump
          straight to it.
        </p>
      </div>

      <SettingsOverview
        currentModel={instance.anthropicModel}
        telegramConfigured={!!data?.telegramConfigured}
        telegramLinked={!!instance.telegramChatId}
        onNavigate={go}
      />

      <div className="flex flex-col gap-4 md:flex-row md:gap-8">
        <SettingsNav active={tab} onSelect={go} />

        <div className="min-w-0 flex-1 space-y-6 md:max-w-2xl">
          <div className="space-y-1">
            <h2 className="font-heading text-lg font-semibold tracking-tight">
              {activeTab.label}
            </h2>
            <p className="text-muted-foreground text-sm">
              {activeTab.description}
            </p>
          </div>

          {tab === "models" && (
            <>
              <SettingsSection id="model">
                <ModelSettings
                  currentModel={instance.anthropicModel}
                  currentAgentAModel={instance.agentAModel}
                />
              </SettingsSection>
              <SettingsSection id="ai-key">
                <AnthropicApiKeySettings />
              </SettingsSection>
              <SettingsSection id="connect-provider">
                <ConnectProviderSettings />
              </SettingsSection>
              <SettingsSection id="hydradb-key">
                <HydraApiKeySettings />
              </SettingsSection>
              <SettingsSection id="coding-subscriptions">
                <CodingSubscriptionsSettings />
              </SettingsSection>
              <SettingsSection id="custom-models">
                <CustomModelsSettings />
              </SettingsSection>
              <SettingsSection id="tools">
                <ComposioApiKeySettings />
              </SettingsSection>
              <SettingsSection id="voice">
                <VoiceSettings />
              </SettingsSection>
            </>
          )}

          {tab === "agent" && (
            <>
              <SettingsSection id="personalities">
                <PersonalitySettings />
              </SettingsSection>
              <SettingsSection id="skills">
                <SkillsSettings />
              </SettingsSection>
              <SettingsSection id="mcp-servers">
                <McpServersSettings />
              </SettingsSection>
              <SettingsSection id="timezone">
                <TimezoneSettings currentTimezone={data?.timezone ?? "UTC"} />
              </SettingsSection>
            </>
          )}

          {tab === "schedules" && (
            <>
              <SettingsSection id="scheduled-tasks">
                <CronJobsSettings />
              </SettingsSection>
              <SettingsSection id="telegram">
                <TelegramSettings configured={!!data?.telegramConfigured} />
              </SettingsSection>
            </>
          )}

          {tab === "memory" && (
            <>
              <SettingsSection id="memory">
                <MemorySettings />
              </SettingsSection>
              <SettingsSection id="buckets">
                <KnowledgeBucketsSettings />
              </SettingsSection>
              <SettingsSection id="knowledge-sources">
                <KnowledgeSourcesSettings />
              </SettingsSection>
              {hydraOn && (
                <SettingsSection id="connected-sources">
                  <ConnectedSourcesSettings />
                </SettingsSection>
              )}
            </>
          )}

          {tab === "account" && (
            <>
              {signIn}
              <SettingsSection id="mac-app">
                <MacAppSettings />
              </SettingsSection>
              <SettingsSection id="setup">
                <RerunSetup />
              </SettingsSection>
              <SettingsSection id="danger-zone">
                <DangerZone />
              </SettingsSection>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
