"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { keepPreviousData } from "@tanstack/react-query";
import { Brain, Search, Send, Trash2, Upload } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import {
  ITEMS_MAX,
  ITEMS_PAGE,
} from "~/server/api/routers/office/spaces/listItems.schema";
import {
  shareToSpaceInput,
  type ShareToSpaceInput,
} from "~/server/api/routers/office/spaces/share.schema";
import { SpaceUploadZone } from "../../_components/space-upload-zone";
import { relative } from "./office-model";

const KIND_LABEL: Record<string, string> = {
  share: "note",
  bot_line: "bot",
  task_result: "task result",
  smoke_break: "smoke break",
  source_record: "source",
  file: "file",
};

// The space's memory: share a note or a file into it, search it (every hit says who
// it came from), and see what's in it with delete for your own items.
export function SpaceMemoryCard({
  spaceId,
  spaceName,
  role,
  nowMs,
}: {
  spaceId: string;
  spaceName: string;
  role: "owner" | "member";
  nowMs: number;
}) {
  const utils = trpc.useUtils();
  const [limit, setLimit] = useState(ITEMS_PAGE);
  const [botLines, setBotLines] = useState(true);
  const items = trpc.office.spaces.listItems.useQuery(
    { spaceId, limit, botLines },
    { refetchInterval: 30_000, placeholderData: keepPreviousData },
  );
  const listed = items.data?.items ?? [];
  const total = items.data?.total ?? 0;
  const share = trpc.office.spaces.share.useMutation();
  const remove = trpc.office.spaces.deleteItem.useMutation();
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const search = trpc.office.spaces.search.useQuery(
    { spaceId, query: asked },
    { enabled: asked.length > 0 },
  );
  const [adding, setAdding] = useState<"note" | "file" | null>(null);
  const form = useForm<ShareToSpaceInput>({
    resolver: zodResolver(shareToSpaceInput),
    defaultValues: { spaceId, title: "", text: "" },
  });

  const onShare = async (values: ShareToSpaceInput) => {
    try {
      await share.mutateAsync(values);
      showSuccessToast(`Shared with ${spaceName}`);
      form.reset({ spaceId, title: "", text: "" });
      setAdding(null);
      await Promise.all([
        utils.office.spaces.listItems.invalidate({ spaceId }),
        utils.office.spaces.getLog.invalidate({ spaceId }),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };
  const onDelete = async (itemId: string) => {
    try {
      await remove.mutateAsync({ spaceId, itemId });
      await Promise.all([
        utils.office.spaces.listItems.invalidate({ spaceId }),
        utils.office.spaces.getLog.invalidate({ spaceId }),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="flex flex-row items-center justify-between px-4">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Brain className="size-4" />
          Shared memory
        </CardTitle>
        <Badge variant="secondary" className="tabular-nums">
          {total}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 px-4 text-sm">
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            setAsked(query.trim());
          }}
        >
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`What does ${spaceName} know about…`}
            className="h-9"
            aria-label="Search the space's memory"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            className="h-9 shrink-0"
            aria-label="Search"
            disabled={!query.trim()}
          >
            {search.isFetching ? (
              <Spinner className="size-4" />
            ) : (
              <Search className="size-4" />
            )}
          </Button>
        </form>
        {asked && (
          <div className="flex flex-col gap-1.5">
            {search.error ? (
              <p className="text-destructive text-xs">{search.error.message}</p>
            ) : search.data?.hits.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                Nothing in {spaceName}&apos;s memory matches that yet.
              </p>
            ) : (
              search.data?.hits.map((hit, i) => (
                <div
                  key={`${hit.title ?? ""}-${i}`}
                  className="bg-muted/40 rounded-lg px-3 py-2"
                >
                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-[11px]">
                    <span className="text-foreground font-medium">
                      {hit.from.bot
                        ? `${hit.from.bot} (${hit.from.owner}'s)`
                        : hit.from.owner}
                    </span>
                    <span>· {KIND_LABEL[hit.from.kind] ?? hit.from.kind}</span>
                    {hit.at && <span>· {relative(hit.at, nowMs)}</span>}
                  </div>
                  <p
                    dir="auto"
                    className="mt-0.5 line-clamp-4 text-xs leading-snug"
                  >
                    {hit.text}
                  </p>
                </div>
              ))
            )}
            <button
              type="button"
              className="text-muted-foreground self-start text-xs underline"
              onClick={() => {
                setAsked("");
                setQuery("");
              }}
            >
              Clear
            </button>
          </div>
        )}

        {adding === "file" ? (
          <div className="flex flex-col gap-2">
            <SpaceUploadZone spaceId={spaceId} />
            <p className="text-muted-foreground text-xs">
              Everyone in {spaceName}, and their agents, can read what you add.
            </p>
            <Button
              size="sm"
              variant="ghost"
              className="h-9 self-start"
              onClick={() => setAdding(null)}
            >
              Close
            </Button>
          </div>
        ) : adding === "note" ? (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onShare)}
              className="flex flex-col gap-2"
            >
              <FormField
                control={form.control}
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <Input placeholder="Title" className="h-9" autoFocus {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="text"
                render={({ field }) => (
                  <FormItem>
                    <FormControl>
                      <Textarea
                        placeholder="What the space should know. Everyone in it, and their agents, can read it."
                        rows={4}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="flex gap-2">
                <Button type="submit" size="sm" className="h-9" disabled={share.isPending}>
                  {share.isPending ? (
                    <Spinner className="size-4" />
                  ) : (
                    <Send className="size-4" />
                  )}
                  Share
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-9"
                  onClick={() => setAdding(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </Form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="h-9"
              onClick={() => setAdding("note")}
            >
              <Send className="size-4" />
              Share a note
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-9"
              onClick={() => setAdding("file")}
            >
              <Upload className="size-4" />
              Add a file
            </Button>
          </div>
        )}

        {items.isLoading ? null : items.error ? (
          <p className="text-destructive text-xs">{items.error.message}</p>
        ) : listed.length > 0 ? (
          <ul className="flex max-h-[320px] flex-col gap-1 overflow-y-auto">
            {listed.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-2 rounded-md px-1 py-1 text-xs"
              >
                <div className="min-w-0">
                  <div dir="auto" className="truncate text-start leading-snug">
                    {item.label}
                  </div>
                  <div className="text-muted-foreground">
                    {item.ownerName} · {KIND_LABEL[item.kind] ?? item.kind} ·{" "}
                    {relative(item.createdAt, nowMs)}
                  </div>
                </div>
                {(item.mine || role === "owner") && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive size-7 shrink-0"
                    aria-label="Remove from the space's memory"
                    disabled={remove.isPending}
                    onClick={() => void onDelete(item.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-xs">
            {botLines
              ? "Nothing shared yet. Share a note or a file, turn on work sharing for a seated bot, or share a task's result from its panel."
              : "Nobody has shared a note, a file or a result yet."}
          </p>
        )}
        <div className="flex gap-4">
          {total > listed.length && limit < ITEMS_MAX && (
            <button
              type="button"
              className="text-muted-foreground text-xs underline"
              onClick={() =>
                setLimit(Math.min(ITEMS_MAX, Math.max(limit * 3, 200)))
              }
            >
              Show more
            </button>
          )}
          {(!botLines || listed.some((item) => item.kind === "bot_line")) && (
            <button
              type="button"
              className="text-muted-foreground text-xs underline"
              onClick={() => setBotLines(!botLines)}
            >
              {botLines ? "Hide bot lines" : "Show bot lines"}
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
