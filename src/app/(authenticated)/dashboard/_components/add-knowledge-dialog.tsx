"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { parseGraphScope } from "../graph/_components/graph-scope";
import { KnowledgeUploadZone } from "../settings/_components/knowledge-upload-zone";
import { KnowledgeUrlForm } from "../settings/_components/knowledge-url-form";
import { SpaceUploadZone } from "./space-upload-zone";
import { useHydraOn } from "./use-hydra-on";

type Destination = "me" | "company";

const MY_BUCKET = "general";
const GRAPH_PATH = "/dashboard/graph";

// Add files or a link to a graph from anywhere in the app: the user's own,
// or the company's for employees. The button sits near the top of the
// navigation, as an icon unless it is given a label; opened from the company
// graph, it starts on that one.
export function AddKnowledgeDialog({
  label,
  className,
  tooltipSide,
}: {
  label?: string;
  className?: string;
  tooltipSide?: "right" | "bottom";
}) {
  const pathname = usePathname();
  const hydraOn = useHydraOn();
  const [open, setOpen] = useState(false);
  const [onCompanyGraph, setOnCompanyGraph] = useState(false);
  const { data: company } = trpc.office.spaces.company.useQuery(undefined, {
    staleTime: 60_000,
  });
  const companySpaceId = company?.member ? company.spaceId : null;
  const [chosen, setChosen] = useState<Destination | null>(null);
  const destination: Destination =
    companySpaceId === null
      ? "me"
      : (chosen ?? (onCompanyGraph ? "company" : "me"));

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setChosen(null);
      return;
    }
    const scope =
      pathname === GRAPH_PATH
        ? parseGraphScope(
            new URLSearchParams(window.location.search).get("scope"),
          )
        : null;
    setOnCompanyGraph(
      scope?.kind === "space" && scope.spaceId === companySpaceId,
    );
  };

  const destinations: Array<{
    value: Destination;
    label: string;
    icon: LucideIcon;
  }> = [
    { value: "me", label: hydraOn ? "My graph" : "My memory", icon: User },
    ...(companySpaceId === null
      ? []
      : [
          {
            value: "company" as const,
            label: hydraOn ? "Company graph" : "Company memory",
            icon: Building2,
          },
        ]),
  ];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {label ? (
        <DialogTrigger asChild>
          <Button className={cn("h-11 sm:h-9", className)}>
            <Plus className="size-4" />
            {label}
          </Button>
        </DialogTrigger>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label="Add knowledge"
                className={className}
              >
                <Plus className="size-4" />
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent side={tooltipSide}>Add knowledge</TooltipContent>
        </Tooltip>
      )}
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add knowledge</DialogTitle>
          <DialogDescription>
            {hydraOn
              ? "Claw reads what you add and draws the people, companies and topics in it on the graph, usually within a couple of minutes."
              : "Claw can search what you add and answer from it."}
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
            <KnowledgeUploadZone bucket={MY_BUCKET} />
            <KnowledgeUrlForm bucket={MY_BUCKET} />
            <p className="text-muted-foreground text-xs">
              Only you and your agents can search what you add here.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
