"use client";

import { useState } from "react";
import { Lock } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Skeleton } from "~/components/ui/skeleton";

export function SlackChannelPicker({
  connectedAccountId,
  value,
  onChange,
}: {
  connectedAccountId: string;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [filter, setFilter] = useState("");
  const { data, isLoading, error } =
    trpc.assistant.sources.slackChannels.useQuery({ connectedAccountId });

  if (isLoading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-6 w-3/5" />
      </div>
    );
  }
  if (error) {
    return (
      <p className="text-destructive text-sm">
        Channels could not be listed: {error.message}
      </p>
    );
  }
  const channels = data?.channels ?? [];
  const needle = filter.trim().toLowerCase();
  const visible = needle
    ? channels.filter((channel) => channel.name.toLowerCase().includes(needle))
    : channels;
  const selected = new Set(value);
  const toggle = (id: string, checked: boolean) => {
    const next = new Set(value);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(channels.filter((c) => next.has(c.id)).map((c) => c.id));
  };

  return (
    <div className="space-y-2">
      <Input
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Filter channels"
        aria-label="Filter channels"
        className="min-h-11 sm:min-h-9"
      />
      <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
        {visible.length === 0 ? (
          <li className="text-muted-foreground px-1 py-2 text-sm">
            {channels.length === 0
              ? "No channels are visible to this Slack connection."
              : "No channel matches the filter."}
          </li>
        ) : (
          visible.map((channel) => (
            <li key={channel.id}>
              <label className="hover:bg-muted flex min-h-10 cursor-pointer items-center gap-2 rounded px-1 text-sm">
                <Checkbox
                  checked={selected.has(channel.id)}
                  onCheckedChange={(checked) =>
                    toggle(channel.id, checked === true)
                  }
                />
                <span className="truncate">#{channel.name}</span>
                {channel.isPrivate ? (
                  <Lock
                    aria-label="Private channel"
                    className="text-muted-foreground size-3.5 shrink-0"
                  />
                ) : null}
                {channel.memberCount !== null ? (
                  <span className="text-muted-foreground ml-auto text-xs">
                    {channel.memberCount}
                  </span>
                ) : null}
              </label>
            </li>
          ))
        )}
      </ul>
      <p className="text-muted-foreground text-xs">
        {value.length} selected
        {data?.truncated
          ? " · the workspace has more channels than were listed"
          : ""}
      </p>
    </div>
  );
}
