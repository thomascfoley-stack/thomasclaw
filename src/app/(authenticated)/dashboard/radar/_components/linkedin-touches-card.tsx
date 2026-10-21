"use client";

import { Check, ChevronDown, Copy, ExternalLink, Sparkles } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import dayjs from "~/lib/dayjs";
import { LINKEDIN_TOUCH_LABELS } from "~/server/radar/config";
import { LINKEDIN_TOUCHES, type LinkedinTouch } from "~/server/radar/types";
import { personLabel, safeLinkedInHref } from "./radar-format";

type Account = RouterOutputs["radar"]["getAccount"];
type Person = Account["people"][number];
type ActionRow = Account["actions"][number];
type DraftableTouch = Exclude<LinkedinTouch, "like">;

const MAX_PEOPLE = 8;

function isDraftable(touch: LinkedinTouch): touch is DraftableTouch {
  return touch !== "like";
}

function doneAt(
  actions: readonly ActionRow[],
  personId: string,
  touch: LinkedinTouch,
): Date | null {
  const row = actions.find(
    (a) =>
      a.kind === "linkedin_touch" &&
      a.status === "done_manually" &&
      a.personId === personId &&
      a.touch === touch,
  );
  return row?.sentAt ?? row?.createdAt ?? null;
}

// The assistant's open draft for this person and touch, if any.
function draftFor(
  actions: readonly ActionRow[],
  personId: string,
  touch: LinkedinTouch,
): ActionRow | null {
  return (
    actions.find(
      (a) =>
        a.kind === "linkedin_touch" &&
        a.status === "draft" &&
        a.personId === personId &&
        a.touch === touch &&
        a.draft?.text,
    ) ?? null
  );
}

function PersonTouches({
  person,
  companyId,
  actions,
  drafting,
  defaultOpen,
}: {
  person: Person;
  companyId: string;
  actions: readonly ActionRow[];
  drafting: Account["drafting"];
  defaultOpen: boolean;
}) {
  const utils = trpc.useUtils();
  const mark = trpc.radar.markTouchDone.useMutation();
  const requestDraft = trpc.radar.requestDraft.useMutation();
  const postHref = safeLinkedInHref(person.engagements[0]?.postUrl);
  const canDraft = drafting.hasAssistant && !drafting.active;

  const handleDone = async (touch: LinkedinTouch, draftActionId?: string) => {
    try {
      await mark.mutateAsync({
        companyId,
        personId: person.id,
        touch,
        personName: person.name,
        url: touch === "like" ? postHref : null,
        draftActionId,
      });
      showSuccessToast(`Logged · ${LINKEDIN_TOUCH_LABELS[touch]}`);
      await Promise.all([
        utils.radar.getAccount.invalidate(),
        utils.radar.getQueue.invalidate(),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleDraft = async (touch: DraftableTouch) => {
    try {
      await requestDraft.mutateAsync({
        companyId,
        kind: "linkedin_touch",
        touch,
        personId: person.id,
      });
      showInfoToast("Drafting… this takes about a minute");
      await utils.radar.getAccount.invalidate();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showSuccessToast("Copied");
    } catch {
      showInfoToast("Select the text and copy it by hand");
    }
  };

  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between gap-2 text-left">
        <span className="min-w-0 truncate text-sm">
          <span className="font-medium">
            {personLabel({ name: person.name, title: null })}
          </span>
          {person.title && (
            <span className="text-muted-foreground">{`, ${person.title}`}</span>
          )}
        </span>
        <ChevronDown
          className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-border divide-y">
          {LINKEDIN_TOUCHES.map((touch) => {
            const at = doneAt(actions, person.id, touch);
            const draft = draftFor(actions, person.id, touch);
            const text = draft?.draft?.text ?? null;
            return (
              <li key={touch} className="space-y-2 py-1 text-sm">
                <div className="flex min-h-11 items-center justify-between gap-3">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span>{LINKEDIN_TOUCH_LABELS[touch]}</span>
                    {touch === "like" && postHref && (
                      <a
                        href={postHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline"
                      >
                        Open post
                        <ExternalLink className="size-3" aria-hidden="true" />
                        <span className="sr-only">(opens LinkedIn)</span>
                      </a>
                    )}
                    {isDraftable(touch) && !at && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2 text-xs"
                        disabled={!canDraft || requestDraft.isPending}
                        title={
                          drafting.hasAssistant
                            ? undefined
                            : "Open Chat once to set up your assistant"
                        }
                        onClick={() => void handleDraft(touch)}
                      >
                        <Sparkles className="size-3.5" aria-hidden="true" />
                        {text ? "Draft again" : "Draft text"}
                      </Button>
                    )}
                  </span>
                  {at ? (
                    <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
                      <Check className="size-3.5" aria-hidden="true" />
                      {`Done · ${dayjs(at).fromNow()}`}
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      disabled={mark.isPending}
                      onClick={() => void handleDone(touch, draft?.id)}
                    >
                      Done
                    </Button>
                  )}
                </div>
                {text && !at && (
                  <div className="bg-muted/40 space-y-1.5 rounded-md border p-2">
                    <p className="text-xs whitespace-pre-wrap">{text}</p>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs"
                      onClick={() => void handleCopy(text)}
                    >
                      <Copy className="size-3.5" aria-hidden="true" />
                      Copy
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

// Assisted LinkedIn touches (docs/radar-redesign-plan.md 6.5, R9): Radar
// proposes, the user acts in LinkedIn, then logs it here.
export function LinkedinTouchesCard({ account }: { account: Account }) {
  const people = account.people.slice(0, MAX_PEOPLE);

  return (
    <section aria-label="LinkedIn touches" className="space-y-2">
      <h3 className="text-sm font-medium">LinkedIn touches</h3>
      <p className="text-muted-foreground text-xs">
        Ask the assistant to draft the text, act in LinkedIn, then tick it here.
        Nothing is posted for you.
      </p>
      {people.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No one to reach in this window.
        </p>
      ) : (
        <div className="divide-border divide-y">
          {people.map((person, i) => (
            <PersonTouches
              key={person.id}
              person={person}
              companyId={account.company.id}
              actions={account.actions}
              drafting={account.drafting}
              defaultOpen={i === 0}
            />
          ))}
        </div>
      )}
    </section>
  );
}
