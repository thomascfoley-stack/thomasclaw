import { CircleAlert } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { Card, CardContent } from "~/components/ui/card";

type Overview = RouterOutputs["sdr"]["getOverview"];

// What still stops lanes from running, in the order to fix it.
export function SetupBanner({ overview }: { overview: Overview }) {
  const c = overview.configured;
  const missing: string[] = [];
  if (!c.monacoKey) missing.push("Add the Monaco API key in Settings (made under Thomas's own Monaco login).");
  if (!c.linearKey) missing.push("Add a Linear API key in Settings (SDR 3, 4 and 5 need it).");
  if (!c.cronSecret) missing.push("CRON_SECRET is not set: Run now and the backstop can't start runs.");
  if (!c.replyModel) missing.push("No house model key: the reply watch catches opt-outs by rule and notes other replies as plain replies.");
  if (missing.length === 0) return null;
  return (
    <Card className="border-chart-4/50 py-3">
      <CardContent className="space-y-1.5 px-4 text-sm">
        {missing.map((m) => (
          <p key={m} className="flex items-start gap-2">
            <CircleAlert className="text-chart-4 mt-0.5 size-4 shrink-0" />
            <span className="min-w-0">{m}</span>
          </p>
        ))}
      </CardContent>
    </Card>
  );
}
