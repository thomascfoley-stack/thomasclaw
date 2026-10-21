"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlarmClock,
  CheckCheck,
  Mail,
  MessageSquare,
  RotateCcw,
  Send,
  UserRound,
} from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import dayjs from "~/lib/dayjs";
import { ApproveActionDialog, type ActionDraft } from "./approve-action-dialog";
import type { RadarParams } from "./radar-format";

type Account = RouterOutputs["radar"]["getAccount"];

const DAY_MS = 86_400_000;
const BUTTON_CLASS = "min-h-11 sm:min-h-9";

function localPart(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

function stateLine(triage: Account["triage"]): string | null {
  const parts: string[] = [];
  if (triage.status === "snoozed" && triage.snoozedUntil) {
    parts.push(
      `Snoozed until ${dayjs(triage.snoozedUntil).format("MMM D")}${
        triage.byEmail ? ` by ${localPart(triage.byEmail)}` : ""
      }`,
    );
  } else if (triage.status === "done" && triage.updatedAt) {
    parts.push(`Done since ${dayjs(triage.updatedAt).fromNow()}`);
  }
  if (triage.ownerEmail) parts.push(`Owner: ${triage.ownerEmail}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

// The account's action bar (docs/radar-redesign-plan.md 6.2, 6.6): an
// outward send behind a preview, and the team's triage state in one click.
export function AccountActions({
  account,
  params,
}: {
  account: Account;
  params: RadarParams;
}) {
  const utils = trpc.useUtils();
  const router = useRouter();
  const [draft, setDraft] = useState<ActionDraft | null>(null);
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [ownerOpen, setOwnerOpen] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState(account.triage.ownerEmail ?? "");

  const share = trpc.radar.shareAccountToSlack.useMutation();
  const setTriage = trpc.radar.setTriage.useMutation();
  const requestDraft = trpc.radar.requestDraft.useMutation();
  const setActive = trpc.trustclaw.setActiveConversation.useMutation();

  const companyId = account.company.id;
  const windowLabel = params.window;

  const refresh = async () => {
    await Promise.all([
      utils.radar.getAccount.invalidate(),
      utils.radar.getQueue.invalidate(),
    ]);
  };

  const handleShare = async () => {
    try {
      const res = await share.mutateAsync({ companyId });
      setDraft(res);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const triage = async (
    input: Parameters<typeof setTriage.mutateAsync>[0],
    success: string,
  ) => {
    try {
      await setTriage.mutateAsync(input);
      showSuccessToast(success);
      await refresh();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const snoozed = account.triage.status === "snoozed";
  const done = account.triage.status === "done";
  const line = stateLine(account.triage);
  const drafting = account.drafting.active;
  const hasAssistant = account.drafting.hasAssistant;

  const handleDraftEmail = async () => {
    try {
      await requestDraft.mutateAsync({ companyId, kind: "email_draft" });
      showInfoToast("Drafting… this takes about a minute");
      await utils.radar.getAccount.invalidate();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleOpenChat = async () => {
    const id = account.drafting.conversationId;
    if (!id) return;
    try {
      await setActive.mutateAsync({ id });
      router.push("/dashboard");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <section aria-label="Actions" className="space-y-2">
      <h3 className="text-sm font-medium">Actions</h3>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className={BUTTON_CLASS}
          disabled={share.isPending}
          onClick={() => void handleShare()}
        >
          {share.isPending ? <Spinner /> : <Send />}
          Send to Slack
        </Button>

        <Button
          variant="outline"
          size="sm"
          className={BUTTON_CLASS}
          disabled={!hasAssistant || drafting || requestDraft.isPending}
          title={
            hasAssistant ? undefined : "Open Chat once to set up your assistant"
          }
          onClick={() => void handleDraftEmail()}
        >
          {requestDraft.isPending ? <Spinner /> : <Mail />}
          Draft email
        </Button>

        {drafting && (
          <Badge variant="secondary" className="gap-1.5">
            <Spinner size="sm" />
            Drafting…
          </Badge>
        )}

        {account.drafting.conversationId && (
          <Button
            variant="ghost"
            size="sm"
            className={BUTTON_CLASS}
            disabled={setActive.isPending}
            onClick={() => void handleOpenChat()}
          >
            <MessageSquare />
            Open in chat
          </Button>
        )}

        <Popover open={snoozeOpen} onOpenChange={setSnoozeOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={BUTTON_CLASS}
              disabled={setTriage.isPending}
            >
              <AlarmClock />
              {snoozed ? "Snoozed" : "Snooze"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-48 p-1">
            <div className="flex flex-col">
              <Button
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  setSnoozeOpen(false);
                  void triage(
                    {
                      companyId,
                      status: "snoozed",
                      until: new Date(Date.now() + 7 * DAY_MS),
                    },
                    "Snoozed for 7 days",
                  );
                }}
              >
                7 days
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="justify-start"
                onClick={() => {
                  setSnoozeOpen(false);
                  void triage(
                    {
                      companyId,
                      status: "snoozed",
                      until: new Date(Date.now() + 30 * DAY_MS),
                    },
                    "Snoozed for 30 days",
                  );
                }}
              >
                30 days
              </Button>
              {snoozed && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="justify-start"
                  onClick={() => {
                    setSnoozeOpen(false);
                    void triage(
                      { companyId, status: "open" },
                      "Snooze cleared",
                    );
                  }}
                >
                  Clear snooze
                </Button>
              )}
            </div>
          </PopoverContent>
        </Popover>

        <Button
          variant="outline"
          size="sm"
          className={BUTTON_CLASS}
          disabled={setTriage.isPending}
          onClick={() =>
            void triage(
              { companyId, status: done ? "open" : "done" },
              done ? "Reopened" : "Marked done",
            )
          }
        >
          {done ? <RotateCcw /> : <CheckCheck />}
          {done ? "Reopen" : "Mark done"}
        </Button>

        <Popover
          open={ownerOpen}
          onOpenChange={(o) => {
            setOwnerOpen(o);
            if (o) setOwnerEmail(account.triage.ownerEmail ?? "");
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={BUTTON_CLASS}
              disabled={setTriage.isPending}
            >
              <UserRound />
              Owner
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-72">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const value = ownerEmail.trim();
                if (!value) return;
                setOwnerOpen(false);
                void triage(
                  { companyId, ownerEmail: value },
                  `Owner set to ${value}`,
                );
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor={`radar-owner-${companyId}`}>Owner</Label>
                <Input
                  id={`radar-owner-${companyId}`}
                  type="email"
                  placeholder="name@hydradb.com"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                />
              </div>
              <div className="flex justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!account.triage.ownerEmail}
                  onClick={() => {
                    setOwnerOpen(false);
                    void triage(
                      { companyId, ownerEmail: null },
                      "Owner cleared",
                    );
                  }}
                >
                  Clear
                </Button>
                <Button type="submit" size="sm" disabled={!ownerEmail.trim()}>
                  Save
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      </div>
      {line && <p className="text-muted-foreground text-xs">{line}</p>}

      <ApproveActionDialog
        open={draft !== null}
        onOpenChange={(o) => {
          if (!o) setDraft(null);
        }}
        draft={draft}
        onDone={() => void refresh()}
        key={`${companyId}-${windowLabel}`}
      />
    </section>
  );
}
