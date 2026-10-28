"use client";

import { useState } from "react";
import { Inbox } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "~/components/ui/card";
import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";

// The consent query reads one row in our own database. Mail reaches the
// model only from a brief generated after the user allows the model shown.
export function InboxSortingCard() {
  const utils = trpc.useUtils();
  const [agreed, setAgreed] = useState(false);
  const consent = trpc.assistant.brief.getSortingConsent.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const grant = trpc.assistant.brief.grantSortingConsent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.assistant.brief.getSortingConsent.invalidate(),
  });
  const revoke = trpc.assistant.brief.revokeSortingConsent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.assistant.brief.getSortingConsent.invalidate(),
  });

  return (
    <Card role="region" aria-labelledby="sorting-heading">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="sorting-heading"
            className="flex items-center gap-2 font-semibold"
          >
            <Inbox aria-hidden="true" className="size-4" />
            Inbox sorting
          </h2>
          <Badge variant="secondary">Uses your selected model</Badge>
        </div>
        <CardDescription>
          Sorts the brief’s mail into what needs you and what can wait, each
          with a one-line reason. Promotions, auto-replies and invitation
          answers are set aside by rules with no model call.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {consent.isLoading ? (
          <Skeleton className="h-24 rounded-lg" />
        ) : consent.error || !consent.data ? (
          <ErrorDisplay
            message="Your inbox sorting settings could not be loaded."
            retryText="Try again"
            onRetry={() => void consent.refetch()}
          />
        ) : !consent.data.active ? (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="space-y-1 text-sm">
              <p className="font-medium">
                {consent.data.granted
                  ? "Your selected model changed. Review this again."
                  : "Allow inbox sorting for this model"}
              </p>
              <p className="text-muted-foreground">
                Whenever a brief is made (here, in the Assistant thread or as
                your daily brief), the sender, recipients, subject, date and
                Gmail’s short snippet of each message the rules leave are sent
                to the provider behind{" "}
                <span className="font-medium break-all">
                  {consent.data.currentModel}
                </span>
                , one message at a time. Until you allow it, the brief uses the
                rules only.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id="sorting-consent"
                checked={agreed}
                onCheckedChange={(value) => setAgreed(value === true)}
                className="mt-0.5"
              />
              <Label htmlFor="sorting-consent" className="text-sm leading-snug">
                I agree to send this data to that provider whenever a brief is
                made.
              </Label>
            </div>
            <Button
              className="min-h-11"
              disabled={!agreed || grant.isPending}
              onClick={async () => {
                if (!consent.data) return;
                await grant.mutateAsync({
                  model: consent.data.currentModel,
                  agree: true,
                });
                setAgreed(false);
              }}
            >
              {grant.isPending ? "Saving…" : "Allow for this model"}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-muted-foreground text-sm break-all">
              Sorting with {consent.data.currentModel}.
            </p>
            <Button
              variant="ghost"
              className="min-h-11"
              disabled={revoke.isPending}
              onClick={() => void revoke.mutateAsync()}
            >
              {revoke.isPending ? "Turning off…" : "Turn off"}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
