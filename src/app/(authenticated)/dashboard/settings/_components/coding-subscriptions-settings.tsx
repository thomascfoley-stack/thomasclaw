"use client";

import { SquareTerminal } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Separator } from "~/components/ui/separator";
import { ErrorDisplay } from "~/components/core/error-display";
import { ClaudeCodeConnection } from "./claude-code-connection";
import { CodexConnection } from "./codex-connection";
import { CodingSubscriptionsSettingsSkeleton } from "./coding-subscriptions-settings.skeleton";

const PAIRING_POLL_MS = 3000;

export function CodingSubscriptionsSettings() {
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getHarnessConnections.useQuery(undefined, {
      refetchInterval: (query) =>
        query.state.data?.codex.pairingUntil ? PAIRING_POLL_MS : false,
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SquareTerminal className="h-4 w-4" />
          Coding subscriptions
        </CardTitle>
        <CardDescription>
          Connect the Claude Code and Codex plans you already pay for, so Ultra
          Agent sessions can run on them. Each is stored encrypted and only
          works inside its own harness. Ultra Agent runs don&apos;t use them
          yet.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <ErrorDisplay
            message="Failed to load your coding subscriptions"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        )}
        {!error && isLoading && <CodingSubscriptionsSettingsSkeleton />}
        {!error && data && (
          <>
            <ClaudeCodeConnection status={data.claudeCode} />
            <Separator />
            <CodexConnection status={data.codex} />
          </>
        )}
      </CardContent>
    </Card>
  );
}
