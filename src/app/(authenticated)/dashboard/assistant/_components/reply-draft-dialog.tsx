"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  PenLine,
  TriangleAlert,
} from "lucide-react";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import type { AssistantBrief } from "~/server/assistant/brief/brief.schema";
import { SendDraftDialog } from "./send-draft-dialog";

type Candidate = AssistantBrief["mail"]["items"][number];

function replySubject(subject: string): string {
  const trimmed = subject.trim();
  return /^re:/i.test(trimmed) ? trimmed : `Re: ${trimmed}`.trim();
}

// The Assistant's draft write, with its own confirmation. The recipient is
// derived on the server from the chosen message; the user writes the text;
// nothing is sent from here, and the result says whether the draft was read
// back. With sends on, the result offers the separate Send dialog.
export function ReplyDraftDialog({
  message,
  sendsEnabled = false,
}: {
  message: Candidate;
  sendsEnabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(() => replySubject(message.subject));
  const [body, setBody] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const create = trpc.assistant.createReplyDraft.useMutation({
    onError: trpcToastOnError,
  });

  const result = create.data;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setConfirmed(false);
          create.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9">
          <PenLine aria-hidden="true" className="size-4" />
          Draft reply
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Draft a reply in Gmail</DialogTitle>
          <DialogDescription>
            Creates a draft in your own Gmail, addressed to the sender of this
            message.{" "}
            {sendsEnabled
              ? "Creating it sends nothing; you can review it and send it as a separate step."
              : "It is never sent from here."}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="space-y-3 text-sm">
            {result.outcome === "created" ? (
              <>
                <p className="flex items-start gap-2 font-medium">
                  {result.verification.status === "verified" ? (
                    <CheckCircle2
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                  ) : (
                    <TriangleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0"
                    />
                  )}
                  <span>
                    {result.verification.status === "verified"
                      ? "Draft created and read back from Gmail."
                      : result.verification.status === "mismatch"
                        ? "Draft created, but what Gmail holds differs."
                        : "Draft created, but it could not be read back."}
                  </span>
                </p>
                <p className="text-muted-foreground break-words">
                  To: {result.draft.to} · Subject: {result.draft.subject}
                </p>
                {result.verification.notice && (
                  <p className="bg-muted rounded-md p-3 break-words">
                    {result.verification.notice}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  {result.draft.url.startsWith("https://") && (
                    <a
                      className="text-primary inline-flex min-h-11 items-center gap-1 underline underline-offset-4"
                      href={result.draft.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open in Gmail drafts
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  )}
                  {sendsEnabled && (
                    <SendDraftDialog draftId={result.draft.id} />
                  )}
                </div>
              </>
            ) : (
              <>
                <p className="flex items-start gap-2 font-medium">
                  <TriangleAlert
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>Outcome unknown</span>
                </p>
                <p className="bg-muted rounded-md p-3 break-words">
                  {result.notice}
                </p>
              </>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setOpen(false)}
              >
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!confirmed) return;
              await create.mutateAsync({
                messageId: message.id,
                subject,
                body,
                confirm: true,
              });
            }}
          >
            <div className="space-y-1 text-sm">
              <p className="text-muted-foreground">To (from the message)</p>
              <p className="break-words">{message.from || "Unknown sender"}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor={`draft-subject-${message.id}`}>Subject</Label>
              <Input
                id={`draft-subject-${message.id}`}
                value={subject}
                maxLength={300}
                onChange={(event) => setSubject(event.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`draft-body-${message.id}`}>Your reply</Label>
              <Textarea
                id={`draft-body-${message.id}`}
                value={body}
                maxLength={10_000}
                rows={6}
                onChange={(event) => setBody(event.target.value)}
                placeholder="Write the reply yourself. No model is involved here."
                required
              />
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id={`draft-confirm-${message.id}`}
                checked={confirmed}
                onCheckedChange={(value) => setConfirmed(value === true)}
                className="mt-0.5"
              />
              <Label
                htmlFor={`draft-confirm-${message.id}`}
                className="text-sm leading-snug"
              >
                Create this as a draft in my Gmail. Nothing is sent.
              </Label>
            </div>
            <DialogFooter>
              <Button
                type="submit"
                className="min-h-11"
                disabled={
                  !confirmed ||
                  create.isPending ||
                  subject.trim().length === 0 ||
                  body.trim().length === 0
                }
              >
                {create.isPending ? "Creating draft…" : "Create draft"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
