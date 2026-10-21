"use client";

import { Check, ChevronDown, ExternalLink } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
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

const MAX_PEOPLE = 8;

function doneAt(
  actions: readonly ActionRow[],
  personId: string,
  touch: LinkedinTouch,
): Date | null {
  const row = actions.find(
    (a) =>
      a.kind === "linkedin_touch" &&
      a.personId === personId &&
      a.touch === touch,
  );
  return row?.createdAt ?? null;
}

function PersonTouches({
  person,
  companyId,
  actions,
  defaultOpen,
}: {
  person: Person;
  companyId: string;
  actions: readonly ActionRow[];
  defaultOpen: boolean;
}) {
  const utils = trpc.useUtils();
  const mark = trpc.radar.markTouchDone.useMutation();
  const postHref = safeLinkedInHref(person.engagements[0]?.postUrl);

  const handleDone = async (touch: LinkedinTouch) => {
    try {
      await mark.mutateAsync({
        companyId,
        personId: person.id,
        touch,
        personName: person.name,
        url: touch === "like" ? postHref : null,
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
            return (
              <li
                key={touch}
                className="flex min-h-11 items-center justify-between gap-3 text-sm"
              >
                <span className="flex min-w-0 items-center gap-2">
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
                    onClick={() => void handleDone(touch)}
                  >
                    Done
                  </Button>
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
        Radar proposes, you act in LinkedIn, then tick it here. Comment, note
        and message text arrive with drafting.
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
              defaultOpen={i === 0}
            />
          ))}
        </div>
      )}
    </section>
  );
}
