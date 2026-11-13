"use client";

import { trpc } from "~/clients/trpc";

export interface SetupNotice {
  id: "anthropic-key" | "composio-key";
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

  // A company member's Claude runs on the company key without one of theirs,
  // and house or company models never need an Anthropic key. Wait for the
  // instance so keyless house users (the default) never see this flash.
  const model = instanceData?.instance?.anthropicModel;
  const modelNeedsKey =
    !!instanceData &&
    !model?.startsWith("house/") &&
    !model?.startsWith("company/");
  if (anthropic && !anthropic.hasKey && !anthropic.companyKey && modelNeedsKey) {
    notices.push({
      id: "anthropic-key",
      tone: "error",
      title: "No Anthropic API key",
      detail:
        "Chat is disabled until you add your own (your Claude usage bills to your account).",
      href: "/dashboard/settings",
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
      href: "/dashboard/settings",
      action: "Add key",
    });
  }

  return notices;
}
