"use client";

import { ChevronDown } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { Badge } from "~/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { ICP_LEVEL_LABELS } from "~/server/radar/config";
import { personLabel, safeLinkedInHref } from "./radar-format";
import { SignalLineRow } from "./signal-line-row";

type People = RouterOutputs["radar"]["getAccount"]["people"];

const OPEN_BY_DEFAULT = 2;

// "People at this account": the post authors competitor reps engaged with,
// ICP buyers first (docs/radar-redesign-plan.md 5.6).
export function AccountPeople({ people }: { people: People }) {
  return (
    <section aria-labelledby="account-people-heading" className="space-y-2">
      <h3 id="account-people-heading" className="text-sm font-medium">
        {`People at this account (${people.length})`}
      </h3>
      {people.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          No people engaged in this window.
        </p>
      ) : (
        <ul className="divide-border divide-y">
          {people.map((person, i) => {
            const href = safeLinkedInHref(person.linkedinUrl);
            const name = personLabel({ name: person.name, title: null });
            return (
              <li key={person.id} className="py-2">
                <Collapsible defaultOpen={i < OPEN_BY_DEFAULT}>
                  <CollapsibleTrigger className="group flex min-h-11 w-full items-start justify-between gap-3 text-left">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="hover:text-primary truncate text-sm font-medium underline-offset-4 hover:underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {name}
                          </a>
                        ) : (
                          <span className="truncate text-sm font-medium">
                            {name}
                          </span>
                        )}
                        {person.isIcpBuyer && (
                          <Badge>
                            {person.icpLevel
                              ? `ICP · ${ICP_LEVEL_LABELS[person.icpLevel]}`
                              : "ICP"}
                          </Badge>
                        )}
                      </div>
                      {person.title && (
                        <p className="text-muted-foreground truncate text-xs">
                          {person.title}
                        </p>
                      )}
                      <p className="text-muted-foreground text-xs">
                        {`${person.engagements.length} ${
                          person.engagements.length === 1
                            ? "engagement"
                            : "engagements"
                        } · last ${dayjs(person.lastAt).fromNow()}`}
                      </p>
                    </div>
                    <ChevronDown
                      className="text-muted-foreground mt-1 size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
                      aria-hidden="true"
                    />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <ul className="border-border mt-2 space-y-2 border-l pl-3">
                      {person.engagements.map((s) => (
                        <li key={s.id}>
                          <SignalLineRow signal={s} showQuality={false} />
                        </li>
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
