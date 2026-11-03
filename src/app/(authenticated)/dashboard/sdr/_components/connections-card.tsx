"use client";

import { CheckCircle2, CircleAlert } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";

// Read-only preflight: what every run checks first.
export function ConnectionsCard() {
  const test = trpc.sdr.testConnections.useMutation({ onError: trpcToastOnError });
  const rows = test.data
    ? ([
        ["Monaco", test.data.monaco],
        ["Linear", test.data.linear],
      ] as const)
    : [];
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Check connections</CardTitle>
        <CardDescription>Calls Monaco&apos;s get_me and Linear&apos;s viewer. Writes nothing.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={test.isPending}
          onClick={() => void test.mutateAsync().catch(() => undefined)}
        >
          {test.isPending ? <Spinner /> : null}
          Check now
        </Button>
        {rows.map(([name, check]) => (
          <p key={name} className="flex items-start gap-2">
            {check.ok ? (
              <CheckCircle2 className="text-primary mt-0.5 size-4 shrink-0" />
            ) : (
              <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
            )}
            <span className="min-w-0 break-words">
              {name}: {check.detail}
            </span>
          </p>
        ))}
      </CardContent>
    </Card>
  );
}
