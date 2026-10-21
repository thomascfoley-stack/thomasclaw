"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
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
import { MeetingPrepResults } from "./meeting-prep-results";
import { MeetingPrepResultsSkeleton } from "./meeting-prep-results.skeleton";

// Consent first, then an explicit click. The consent query reads one row in
// our own database; no calendar, mail or model call happens before "Prepare".
export function MeetingPrepCard() {
  const utils = trpc.useUtils();
  const [agreed, setAgreed] = useState(false);
  const consent = trpc.assistant.getPrepConsent.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });
  const grant = trpc.assistant.grantPrepConsent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.assistant.getPrepConsent.invalidate(),
  });
  const revoke = trpc.assistant.revokePrepConsent.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.assistant.getPrepConsent.invalidate(),
  });
  const prepare = trpc.assistant.prepareMeetings.useMutation({
    onError: trpcToastOnError,
  });

  return (
    <Card role="region" aria-labelledby="prep-heading">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="prep-heading"
            className="flex items-center gap-2 font-semibold"
          >
            <Sparkles aria-hidden="true" className="size-4" />
            Meeting prep
          </h2>
          <Badge variant="secondary">Uses your selected model</Badge>
        </div>
        <CardDescription>
          Today’s meetings with related recent mail, summarized by the model you
          chose in Settings. Every point links to the event or message it came
          from.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {consent.isLoading ? (
          <Skeleton className="h-24 rounded-lg" />
        ) : consent.error || !consent.data ? (
          <ErrorDisplay
            message="Your meeting prep settings could not be loaded."
            retryText="Try again"
            onRetry={() => void consent.refetch()}
          />
        ) : !consent.data.active ? (
          <div className="space-y-4 rounded-lg border p-4">
            <div className="space-y-1 text-sm">
              <p className="font-medium">
                {consent.data.granted
                  ? "Your selected model changed. Review this again."
                  : "Allow meeting prep for this model"}
              </p>
              <p className="text-muted-foreground">
                When you press Prepare, today’s event titles, descriptions,
                locations and attendee names and addresses, plus the subject,
                sender and a short excerpt of up to three recent messages per
                meeting, are sent to the provider behind{" "}
                <span className="font-medium break-all">
                  {consent.data.currentModel}
                </span>
                . Nothing is sent until then, and nothing is stored.
              </p>
            </div>
            <div className="flex items-start gap-3">
              <Checkbox
                id="prep-consent"
                checked={agreed}
                onCheckedChange={(value) => setAgreed(value === true)}
                className="mt-0.5"
              />
              <Label htmlFor="prep-consent" className="text-sm leading-snug">
                I agree to send this data to that provider when I ask for prep.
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
              Allowed for {consent.data.currentModel}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                className="min-h-11"
                disabled={prepare.isPending}
                onClick={() => void prepare.mutateAsync()}
              >
                {prepare.isPending ? "Preparing…" : "Prepare today’s meetings"}
              </Button>
              <Button
                variant="ghost"
                className="min-h-11"
                disabled={revoke.isPending || prepare.isPending}
                onClick={async () => {
                  await revoke.mutateAsync();
                  prepare.reset();
                }}
              >
                Revoke
              </Button>
            </div>
          </div>
        )}
        {prepare.isPending ? (
          <MeetingPrepResultsSkeleton />
        ) : prepare.data ? (
          <MeetingPrepResults data={prepare.data} />
        ) : null}
      </CardContent>
    </Card>
  );
}
