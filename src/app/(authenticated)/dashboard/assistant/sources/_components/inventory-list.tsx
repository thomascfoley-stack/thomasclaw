"use client";

import { ChevronDown } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { EnableSourceDialog } from "./enable-source-dialog";

type Inventory = RouterOutputs["assistant"]["sources"]["inventory"];
type Account = Inventory["accounts"][number];

function supportBadge(support: Account["support"]) {
  switch (support) {
    case "supported":
      return <Badge>Supported</Badge>;
    case "limited":
      return <Badge variant="secondary">Limited</Badge>;
    default:
      return <Badge variant="outline">Unavailable</Badge>;
  }
}

function CatalogList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {title}: none listed in the catalog.
      </p>
    );
  }
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="-ml-2 h-8 gap-1 px-2">
          <ChevronDown aria-hidden="true" className="size-4" />
          {title} ({items.length})
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="text-muted-foreground mt-1 grid gap-0.5 font-mono text-xs sm:grid-cols-2">
          {items.map((item) => (
            <li key={item} className="truncate">
              {item}
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function InventoryList({
  inventory,
  hydraConfigured,
}: {
  inventory: Inventory;
  hydraConfigured: boolean;
}) {
  if (inventory.accounts.length === 0) {
    return (
      <Card>
        <CardContent className="space-y-1 py-6 text-center">
          <h3 className="font-medium">No connected apps</h3>
          <p className="text-muted-foreground text-sm">
            Connect Gmail, Google Calendar or another app in Toolkits first.
          </p>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {inventory.accounts.map((account) => (
        <Card key={account.connectedAccountId}>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="capitalize">
                {account.toolkitName}
              </CardTitle>
              {supportBadge(account.support)}
            </div>
            <CardDescription>
              Account {account.accountStatus.toLowerCase()}
              {account.catalog.toolsCount !== null
                ? ` · ${account.catalog.toolsCount} actions`
                : ""}
              {account.catalog.triggersCount !== null
                ? ` · ${account.catalog.triggersCount} triggers`
                : ""}
              {inventory.triggersWired ? "" : " · polling"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {account.kinds.map((kind) => (
              <div
                key={kind.kind}
                className="bg-muted/40 space-y-2 rounded-md p-3 text-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="font-medium">{kind.label}</p>
                    <p className="text-muted-foreground">{kind.description}</p>
                  </div>
                  {kind.enabledSourceId ? (
                    <Badge variant="secondary">Monitoring</Badge>
                  ) : (
                    <EnableSourceDialog
                      connectedAccountId={account.connectedAccountId}
                      kind={kind.kind}
                      label={kind.label}
                      toolkitSlug={account.toolkitSlug}
                      disabled={
                        !hydraConfigured || account.accountStatus !== "ACTIVE"
                      }
                    />
                  )}
                </div>
                <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-xs">
                  {kind.bounds.map((bound) => (
                    <li key={bound}>{bound}</li>
                  ))}
                </ul>
              </div>
            ))}
            {account.notes.map((note) => (
              <p key={note} className="text-muted-foreground text-xs">
                {note}
              </p>
            ))}
            <div className="space-y-1">
              <CatalogList
                title="Read actions"
                items={account.catalog.readTools}
              />
              <CatalogList title="Triggers" items={account.catalog.triggers} />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
