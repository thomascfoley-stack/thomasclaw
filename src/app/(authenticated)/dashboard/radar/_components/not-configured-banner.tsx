"use client";

import { CircleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";

type Configured = RouterOutputs["radar"]["getSummary"]["configured"];

export function NotConfiguredBanner({
  configured,
}: {
  configured: Configured;
}) {
  if (configured.apify) return null;

  return (
    <div
      role="alert"
      className="border-destructive/30 bg-destructive/10 text-foreground flex items-start gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <CircleAlert
        className="text-destructive mt-0.5 size-4 shrink-0"
        aria-hidden="true"
      />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">Radar is not configured</p>
        <p className="text-muted-foreground">
          {configured.message ??
            "The Apify token is missing, so scans and roster refreshes are off."}
        </p>
      </div>
    </div>
  );
}
