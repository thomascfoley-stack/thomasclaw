import { CheckCircle2, Circle } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Card, CardContent } from "~/components/ui/card";

type Overview = RouterOutputs["sdr"]["getOverview"];

type Step = { done: boolean; text: string };

// What still stands between the SDR and its first scheduled run, in the
// order to do it. Gone once every step is done.
export function SetupChecklist({ overview }: { overview: Overview }) {
  const c = overview.configured;
  const s = overview.settings;
  const steps: Step[] = [
    {
      done: c.monacoKey,
      text: "Add the Monaco API key under Settings (made under Thomas's own Monaco login).",
    },
    {
      done: c.linearKey,
      text: "Add a Linear API key under Settings (SDR 3, 4 and 5 need it).",
    },
    {
      done: c.cronSecret,
      text: "Set the cron secret on the deployment, so Run now and the backstop can start runs.",
    },
    {
      done: !!s.emailCampaignName && !!s.linkedinCampaignName,
      text: "Pick each outbound lane's campaign under Campaigns, or launch a new one there.",
    },
    {
      done: overview.lanes.some((l) => l.lastRun !== null),
      text: "Dry-run a lane from its card and read the report under Runs.",
    },
    {
      done: overview.lanes.some((l) => !l.paused),
      text: "Turn a lane on with its switch once its live canary passed.",
    },
  ];
  if (steps.every((step) => step.done)) return null;
  const remaining = steps.filter((step) => !step.done).length;
  return (
    <Card className="gap-3 py-4">
      <CardContent className="space-y-2 px-4 text-sm">
        <p className="font-medium">
          Setup: {remaining} step{remaining === 1 ? "" : "s"} left
          {!c.replyModel
            ? ". No house model key: the reply watch catches opt-outs by rule and notes other replies as plain replies."
            : ""}
        </p>
        <ol className="space-y-1.5">
          {steps.map((step) => (
            <li key={step.text} className="flex items-start gap-2">
              {step.done ? (
                <CheckCircle2
                  aria-hidden="true"
                  className="text-primary mt-0.5 size-4 shrink-0"
                />
              ) : (
                <Circle
                  aria-hidden="true"
                  className="text-muted-foreground mt-0.5 size-4 shrink-0"
                />
              )}
              <span
                className={
                  step.done ? "text-muted-foreground line-through" : "min-w-0"
                }
              >
                {step.text}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
