"use client";

import { useState } from "react";
import dayjs from "~/lib/dayjs";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { CopyCommand } from "./copy-command";
import { HarnessConnectedRow } from "./harness-connected-row";

type Codex = RouterOutputs["trustclaw"]["getHarnessConnections"]["codex"];
type Pairing = RouterOutputs["trustclaw"]["startCodexPairing"];

export function CodexConnection({ status }: { status: Codex }) {
  const utils = trpc.useUtils();
  const [pairing, setPairing] = useState<Pairing | null>(null);

  const start = trpc.trustclaw.startCodexPairing.useMutation({
    onSuccess: (data) => {
      setPairing(data);
      void utils.trustclaw.getHarnessConnections.invalidate();
    },
    onError: trpcToastOnError,
  });
  const disconnect = trpc.trustclaw.disconnectHarness.useMutation({
    onSuccess: () => {
      showSuccessToast("Codex disconnected");
      setPairing(null);
      void utils.trustclaw.getHarnessConnections.invalidate();
    },
    onError: trpcToastOnError,
  });

  const isBusy = start.isPending || disconnect.isPending;
  const waiting = pairing !== null && status.pairingUntil !== null;
  const showConnected = status.connected && !waiting;

  const begin = async () => {
    try {
      await start.mutateAsync();
    } catch {
      return;
    }
  };

  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">Codex</h3>
        <p className="text-muted-foreground text-xs">
          Runs on your ChatGPT plan.
        </p>
      </div>

      {showConnected && (
        <HarnessConnectedRow
          name="Codex"
          detail={
            status.account ??
            (status.connectedAt
              ? `Since ${dayjs(status.connectedAt).format("MMM D, YYYY")}`
              : "Signed in")
          }
          revokeHint="To end the session itself, sign out of that device in your ChatGPT security settings."
          replaceLabel="Reconnect"
          onReplace={() => void begin()}
          onDisconnect={async () => {
            await disconnect.mutateAsync({ harness: "codex" });
          }}
          isPending={isBusy}
        />
      )}

      {!showConnected && !waiting && (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={isBusy} onClick={() => void begin()}>
            {start.isPending ? <Spinner /> : "Connect"}
          </Button>
          {pairing !== null && !status.connected && (
            <p className="text-muted-foreground text-sm">
              That command expired. Start again for a new one.
            </p>
          )}
        </div>
      )}

      {waiting && pairing && (
        <div className="space-y-2 text-sm">
          <p>
            Run this in a terminal. Codex opens your browser to sign in, then
            hands that sign-in to HydraSpace.
          </p>
          <CopyCommand command={pairing.command} />
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <Spinner />
            Waiting for the command. It works once, until{" "}
            {dayjs(pairing.expiresAt).format("h:mm A")}.
          </p>
        </div>
      )}
    </section>
  );
}
