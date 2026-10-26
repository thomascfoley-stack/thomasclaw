"use client";

import { CircleAlert, ExternalLink } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { APIFY_BILLING_URL } from "~/server/radar/config";

type ApifyBlocked = RouterOutputs["radar"]["getSummary"]["apifyBlocked"];

// Shown while the latest scans failed because Apify refused to start their
// runs (HTTP 402: the account's monthly usage limit).
export function ApifyLimitBanner({
  apifyBlocked,
}: {
  apifyBlocked: ApifyBlocked;
}) {
  if (!apifyBlocked) return null;

  const since = dayjs(apifyBlocked.since);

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
        <p className="font-medium">
          Scans are failing: the Apify account hit its monthly usage limit
        </p>
        <p className="text-muted-foreground">
          {apifyBlocked.scans === 1
            ? "The latest scan"
            : `The last ${apifyBlocked.scans} scans`}{" "}
          (since {since.format("MMM D, h:mm A")}, {since.fromNow()}) could not
          start their Apify runs. Raise the usage limit or upgrade the plan in
          the Apify console under Billing.
        </p>
        <a
          href={APIFY_BILLING_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground inline-flex items-center gap-1 font-medium underline underline-offset-4"
        >
          console.apify.com/billing
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
