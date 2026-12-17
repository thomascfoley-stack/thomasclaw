import { CheckCircle2, CircleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Separator } from "~/components/ui/separator";

type RadarSettingsOutput = RouterOutputs["radar"]["getSettings"];

function pollingReason(c: RadarSettingsOutput["configured"]): string {
  if (!c.baseUrl) return "NEXT_PUBLIC_APP_URL is not set";
  if (!c.webhookSecret) return "the Apify webhook secret is not set";
  return `${c.baseUrl} is not a public https URL`;
}

export function SchedulingCard({
  scheduling,
  configured,
}: {
  scheduling: RadarSettingsOutput["scheduling"];
  configured: RadarSettingsOutput["configured"];
}) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Scheduling</CardTitle>
        <CardDescription>
          Every cron hit, Apify webhook and Sync now also checks runs and
          publishes to Slack.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <ul className="space-y-2">
          <li className="flex items-start gap-2">
            {configured.apify ? (
              <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" />
            ) : (
              <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
            )}
            <span>
              {configured.apify
                ? "Apify token set"
                : "The Apify token is missing: Radar can't scan"}
            </span>
          </li>
          <li className="flex items-start gap-2">
            {configured.webhooks ? (
              <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" />
            ) : (
              <CircleAlert className="text-chart-4 mt-0.5 size-4 shrink-0" />
            )}
            <span className="min-w-0 break-words">
              {configured.webhooks
                ? "Webhooks on: results arrive as soon as Apify finishes"
                : `Polling only: ${pollingReason(configured)}`}
            </span>
          </li>
        </ul>

        <Separator />

        <div className="space-y-2">
          <p className="font-medium">Vercel Cron</p>
          <ul className="space-y-2">
            {scheduling.vercelCrons.map((c) => (
              <li
                key={`${c.path}-${c.schedule}`}
                className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3"
              >
                <span>{c.label}</span>
                <code className="text-muted-foreground text-xs">
                  {c.schedule} UTC
                </code>
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            Hobby: may start up to an hour late.
          </p>
        </div>

        <Separator />

        <div className="space-y-2">
          <p className="font-medium">QStash</p>
          {scheduling.qstash === null ? (
            <p className="text-muted-foreground text-xs">
              Off. Vercel Cron alone runs Radar; stuck runs are caught on the
              next cron hit or Sync now.
            </p>
          ) : (
            <ul className="space-y-2">
              {scheduling.qstash.map((s) => (
                <li key={s.scheduleId} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">{s.scheduleId}</span>
                    {!s.installed ? (
                      <Badge variant="destructive">Missing</Badge>
                    ) : s.isPaused ? (
                      <Badge variant="secondary">Paused</Badge>
                    ) : s.destinationMismatch ? (
                      <Badge variant="secondary">Wrong destination</Badge>
                    ) : (
                      <Badge variant="outline">OK</Badge>
                    )}
                  </div>
                  <code className="text-muted-foreground block text-xs break-all">
                    {s.cron}
                  </code>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
