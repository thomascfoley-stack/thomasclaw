"use client";

import Link from "next/link";
import { trpc } from "~/clients/trpc";
import { settingsHref } from "../../settings/_components/settings-tabs";

const CONNECT_HREF = settingsHref("models", "coding-subscriptions");

export function UltraAgentNote() {
  const { data } = trpc.trustclaw.getHarnessConnections.useQuery();
  const connected = [
    data?.claudeCode.connected ? "Claude Code" : null,
    data?.codex.connected ? "Codex" : null,
  ].filter((name): name is string => name !== null);

  return (
    <p className="text-muted-foreground/70 mt-1 text-xs" role="status">
      Ultra Agent is on. Swarm runs aren&apos;t available yet, so this message
      will run as a normal agent.{" "}
      {data && connected.length > 0 && (
        <>Connected for when they are: {connected.join(" and ")}.</>
      )}
      {data && connected.length === 0 && (
        <Link
          href={CONNECT_HREF}
          className="hover:text-foreground underline underline-offset-2"
        >
          Connect Claude Code or Codex
        </Link>
      )}
    </p>
  );
}
