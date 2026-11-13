"use client";

import { useState } from "react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { connectClaudeCodeInput } from "~/server/api/routers/trustclaw/connectClaudeCode.schema";
import { CopyCommand } from "./copy-command";
import { HarnessConnectedRow } from "./harness-connected-row";

type ClaudeCode =
  RouterOutputs["trustclaw"]["getHarnessConnections"]["claudeCode"];

export function ClaudeCodeConnection({ status }: { status: ClaudeCode }) {
  const utils = trpc.useUtils();
  const [token, setToken] = useState("");
  const [editing, setEditing] = useState(false);

  const connect = trpc.trustclaw.connectClaudeCode.useMutation({
    onSuccess: () => {
      showSuccessToast("Claude Code connected");
      setToken("");
      setEditing(false);
      void utils.trustclaw.getHarnessConnections.invalidate();
    },
    onError: trpcToastOnError,
  });
  const disconnect = trpc.trustclaw.disconnectHarness.useMutation({
    onSuccess: () => {
      showSuccessToast("Claude Code disconnected");
      void utils.trustclaw.getHarnessConnections.invalidate();
    },
    onError: trpcToastOnError,
  });

  const parsed = connectClaudeCodeInput.safeParse({ token });
  const isBusy = connect.isPending || disconnect.isPending;
  const showForm = status.allowed && (editing || !status.connected);

  const save = async () => {
    if (!parsed.success || isBusy) return;
    try {
      await connect.mutateAsync(parsed.data);
    } catch {
      return;
    }
  };

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">Claude Code</h3>
        <p className="text-muted-foreground text-xs">
          Runs on your Claude Pro, Max, Team or Enterprise plan.
        </p>
      </div>

      {!status.allowed && !status.connected && (
        <p className="text-muted-foreground text-sm">
          Connecting a Claude plan is limited to company accounts. Add an
          Anthropic API key above instead.
        </p>
      )}

      {status.connected && !editing && (
        <HarnessConnectedRow
          name="Claude Code"
          detail={status.hint ?? "Token saved"}
          revokeHint="The token itself stays valid until it expires or you sign that session out in your Claude account."
          replaceLabel="Replace"
          onReplace={() => setEditing(true)}
          onDisconnect={async () => {
            await disconnect.mutateAsync({ harness: "claude_code" });
          }}
          isPending={isBusy}
        />
      )}

      {showForm && (
        <ol className="space-y-3 text-sm">
          <li className="space-y-2">
            <p>1. Run this in a terminal and approve in the browser.</p>
            <CopyCommand command="claude setup-token" />
          </li>
          <li className="space-y-2">
            <Label htmlFor="claude-code-token">
              2. Paste the token it prints.
            </Label>
            <Input
              id="claude-code-token"
              type="password"
              autoComplete="off"
              placeholder="sk-ant-oat…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void save();
              }}
              disabled={isBusy}
            />
          </li>
          <li className="flex flex-wrap items-center gap-2">
            <Button
              disabled={!parsed.success || isBusy}
              onClick={() => void save()}
            >
              {connect.isPending ? <Spinner /> : "Connect"}
            </Button>
            {status.connected && (
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setToken("");
                }}
                disabled={isBusy}
              >
                Cancel
              </Button>
            )}
          </li>
        </ol>
      )}
    </section>
  );
}
