"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail, RefreshCw, Trash2 } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showErrorToast,
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";

type ActionRow = RouterOutputs["radar"]["getAccount"]["actions"][number];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BUTTON_CLASS = "min-h-11 sm:min-h-9";

// One editable email draft (docs/radar-redesign-plan.md 6.3): the user
// fixes the recipient, subject and body, then saves it to their own Gmail
// drafts. Nothing is sent from here.
export function EmailDraftEditor({
  row,
  companyId,
  drafting,
  onChanged,
}: {
  row: ActionRow;
  companyId: string;
  drafting: boolean;
  onChanged: () => Promise<void>;
}) {
  const [to, setTo] = useState(row.draft?.to ?? "");
  const [subject, setSubject] = useState(row.draft?.subject ?? "");
  const [body, setBody] = useState(row.draft?.body ?? "");
  const [instructions, setInstructions] = useState("");
  const [regenerateOpen, setRegenerateOpen] = useState(false);
  const [gmailFailed, setGmailFailed] = useState(false);

  const updateDraft = trpc.radar.updateDraft.useMutation();
  const approve = trpc.radar.approveAction.useMutation();
  const cancel = trpc.radar.cancelAction.useMutation();
  const requestDraft = trpc.radar.requestDraft.useMutation();

  const validTo = EMAIL_PATTERN.test(to.trim());
  const pending =
    updateDraft.isPending ||
    approve.isPending ||
    cancel.isPending ||
    requestDraft.isPending;

  const handleSave = async () => {
    if (!validTo || !subject.trim() || !body.trim()) return;
    try {
      const updated = await updateDraft.mutateAsync({
        actionId: row.id,
        to: to.trim(),
        subject: subject.trim(),
        body: body.trim(),
      });
      const res = await approve.mutateAsync({
        actionId: row.id,
        previewHash: updated.previewHash,
      });
      const o = res.outcome;
      if (o.outcome === "sent") {
        setGmailFailed(false);
        showSuccessToast("Saved to your Gmail drafts");
      } else if (o.outcome === "released") {
        setGmailFailed(true);
        showErrorToast(
          `Gmail did not accept the draft (${o.error}). Connect Gmail in Toolkits and try again.`,
        );
      } else if (o.outcome === "unknown") {
        showInfoToast(
          "Gmail did not confirm. Check your drafts before saving again.",
        );
      } else {
        showInfoToast("This draft was already handled.");
      }
      await onChanged();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleRegenerate = async () => {
    const text = instructions.trim();
    setRegenerateOpen(false);
    try {
      await requestDraft.mutateAsync({
        companyId,
        kind: "email_draft",
        personId: row.personId ?? undefined,
        instructions: text.length > 0 ? text : undefined,
        supersedesId: row.id,
      });
      setInstructions("");
      showInfoToast("Drafting… this takes about a minute");
      await onChanged();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleDiscard = async () => {
    try {
      await cancel.mutateAsync({ actionId: row.id });
      showSuccessToast("Draft discarded");
      await onChanged();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="space-y-1.5">
        <Label htmlFor={`radar-draft-to-${row.id}`}>To</Label>
        <Input
          id={`radar-draft-to-${row.id}`}
          type="email"
          placeholder="name@company.com"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          aria-invalid={to.length > 0 && !validTo}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`radar-draft-subject-${row.id}`}>Subject</Label>
        <Input
          id={`radar-draft-subject-${row.id}`}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`radar-draft-body-${row.id}`}>Body</Label>
        <Textarea
          id={`radar-draft-body-${row.id}`}
          className="min-h-40"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {row.draft?.rationale && (
        <div className="space-y-0.5">
          <p className="text-xs font-medium">Why this draft</p>
          <p className="text-muted-foreground text-xs">{row.draft.rationale}</p>
        </div>
      )}
      {gmailFailed && (
        <p className="text-muted-foreground text-xs">
          Gmail is not connected for your account.{" "}
          <Link
            href="/dashboard/toolkits"
            className="text-primary underline-offset-4 hover:underline"
          >
            Connect Gmail in Toolkits
          </Link>
          , then save again.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          className={BUTTON_CLASS}
          disabled={pending || !validTo || !subject.trim() || !body.trim()}
          onClick={() => void handleSave()}
        >
          {updateDraft.isPending || approve.isPending ? <Spinner /> : <Mail />}
          Save to Gmail drafts
        </Button>
        <Popover open={regenerateOpen} onOpenChange={setRegenerateOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={BUTTON_CLASS}
              disabled={pending || drafting}
            >
              <RefreshCw />
              Regenerate
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void handleRegenerate();
              }}
            >
              <div className="space-y-1.5">
                <Label htmlFor={`radar-draft-instructions-${row.id}`}>
                  Anything to change?
                </Label>
                <Textarea
                  id={`radar-draft-instructions-${row.id}`}
                  placeholder="Shorter, mention the webinar…"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={pending}>
                  Draft again
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
        <Button
          variant="ghost"
          size="sm"
          className={BUTTON_CLASS}
          disabled={pending}
          onClick={() => void handleDiscard()}
        >
          <Trash2 />
          Discard
        </Button>
      </div>
    </div>
  );
}
