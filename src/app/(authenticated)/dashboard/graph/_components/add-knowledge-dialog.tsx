"use client";

import { useState } from "react";
import { Building2, Plus, User, type LucideIcon } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { cn } from "~/lib/utils";
import { KnowledgeUploadZone } from "../../settings/_components/knowledge-upload-zone";
import { KnowledgeUrlForm } from "../../settings/_components/knowledge-url-form";
import type { GraphScope } from "./graph-scope";
import { SpaceUploadZone } from "./space-upload-zone";

type Destination = "me" | "company";

const MY_BUCKET = "general";

// Add files or a link to a graph from the graph page: the user's own, or
// the company's for employees. It opens on the graph being looked at.
export function AddKnowledgeDialog({ scope }: { scope: GraphScope }) {
  const [open, setOpen] = useState(false);
  const { data: company } = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 60_000,
  });
  const companySpaceId = company?.member ? company.spaceId : null;
  const viewingCompany =
    scope.kind === "space" && scope.spaceId === companySpaceId;
  const [chosen, setChosen] = useState<Destination | null>(null);
  const destination: Destination =
    companySpaceId === null
      ? "me"
      : (chosen ?? (viewingCompany ? "company" : "me"));

  const destinations: Array<{
    value: Destination;
    label: string;
    icon: LucideIcon;
  }> = [
    { value: "me", label: "My graph", icon: User },
    ...(companySpaceId === null
      ? []
      : [
          {
            value: "company" as const,
            label: "Company graph",
            icon: Building2,
          },
        ]),
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setChosen(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 sm:h-8">
          <Plus className="size-4" />
          <span className="hidden sm:inline">Add knowledge</span>
          <span className="sm:hidden">Add</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add knowledge</DialogTitle>
          <DialogDescription>
            HydraDB reads what you add and draws the people, companies and
            topics in it on the graph, usually within a couple of minutes.
          </DialogDescription>
        </DialogHeader>

        {destinations.length > 1 && (
          <div
            role="radiogroup"
            aria-label="Add to"
            className="border-border grid grid-cols-2 overflow-hidden rounded-lg border"
          >
            {destinations.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={destination === value}
                onClick={() => setChosen(value)}
                className={cn(
                  "flex h-11 items-center justify-center gap-2 text-sm font-medium transition-colors sm:h-9",
                  destination === value
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )}

        {destination === "company" && companySpaceId !== null ? (
          <div className="space-y-2">
            <SpaceUploadZone spaceId={companySpaceId} />
            <p className="text-muted-foreground text-xs">
              Everyone at {company?.name ?? "the company"} can search what you
              add here, and it is saved with your name.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <KnowledgeUploadZone bucket={MY_BUCKET} disabled={false} />
            <KnowledgeUrlForm bucket={MY_BUCKET} disabled={false} />
            <p className="text-muted-foreground text-xs">
              Only you and your agents can search what you add here.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
