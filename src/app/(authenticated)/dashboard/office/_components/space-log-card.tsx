"use client";

import { ScrollText } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { relative } from "./office-model";

// The Space log: every join, seat, share, delete and agent read.
export function SpaceLogCard({
  spaceId,
  nowMs,
}: {
  spaceId: string;
  nowMs: number;
}) {
  const { data, isLoading, error } = trpc.office.spaces.getLog.useQuery(
    { spaceId },
    { refetchInterval: 30_000 },
  );
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-sm tracking-wide uppercase">
          <ScrollText className="size-4" />
          Space log
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 text-sm">
        {isLoading && !data ? null : error ? (
          <p className="text-destructive text-xs">{error.message}</p>
        ) : !data || data.length === 0 ? (
          <p className="text-muted-foreground text-xs">Nothing yet.</p>
        ) : (
          <ol className="relative ml-1.5 flex max-h-[360px] flex-col gap-2 overflow-y-auto border-l pl-3.5">
            {data.map((e) => (
              <li key={e.id} className="relative">
                <span
                  aria-hidden
                  className="bg-border absolute top-1.5 -left-[19px] size-2 rounded-full ring-2"
                  style={{ ["--tw-ring-color" as string]: "var(--card)" }}
                />
                <div className="text-xs leading-snug break-words">{e.label}</div>
                <div className="text-muted-foreground text-[11px]">
                  {relative(e.at, nowMs)}
                  {e.kind === "agent_read" ? " · agent read" : ""}
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
