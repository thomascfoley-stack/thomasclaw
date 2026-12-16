"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import {
  Trash2,
  MessageSquare,
  Pencil,
  Check,
  X,
  Clock,
  BookmarkPlus,
  Users,
  Archive,
  ChevronDown,
} from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Skeleton } from "~/components/ui/skeleton";
import { Switch } from "~/components/ui/switch";
import { Input } from "~/components/ui/input";
import { cn } from "~/lib/utils";
import { PersonalityAvatar } from "~/app/_components/personality-avatar";
import { conversationGroup } from "./conversation-groups";
import { AgentRoster } from "./agents/agent-roster";
import { formatCronExpression, formatCronDate } from "~/lib/cron-format";
import {
  showInfoToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { useVoiceCallStore } from "./chat/voice-call-store";
import { SaveToKnowledgeDialog } from "./save-to-knowledge-dialog";
import { Spinner } from "~/components/ui/spinner";
import { useMemoryOn } from "./use-memory-on";

// Mirror of the server's run-staleness window: runs older than this are
// treated as dead even if the flag wasn't cleared (crashed function).
const RUN_STALE_MS = 5 * 60 * 1000;

export function runningNow(activeRunStartedAt: string | Date | null): boolean {
  if (!activeRunStartedAt) return false;
  return Date.now() - new Date(activeRunStartedAt).getTime() < RUN_STALE_MS;
}

type View = "chats" | "cron";

// Desktop sidebar - fills its resizable panel (DashboardPanels owns the width
// and hides the panel on mobile; the drawer handles small screens).
export function ConversationSidebar() {
  return (
    <aside className="border-sidebar-border bg-sidebar flex h-full w-full flex-col border-r">
      <ConversationSidebarContent />
    </aside>
  );
}

// The shared content - rendered in the desktop aside and the mobile drawer.
export function ConversationSidebarContent({
  onNavigate,
}: {
  onNavigate?: () => void;
}) {
  const utils = trpc.useUtils();
  const memoryOn = useMemoryOn();
  const [view, setView] = useState<View>("chats");
  // Switching (or creating) a chat remounts the chat view, which tears down
  // any in-progress LiveKit call - say so instead of dropping it silently.
  const liveCallActive = useVoiceCallStore((s) => s.liveCallActive);
  const warnIfCallEnds = () => {
    if (liveCallActive) {
      showInfoToast("Switching chats ended the voice call.");
    }
  };

  const { data, error, isLoading, refetch } =
    trpc.trustclaw.getConversations.useQuery(undefined, {
      // Poll while any session has a background run so spinners and
      // completions show up without a manual refresh.
      refetchInterval: (query) =>
        query.state.data?.conversations.some((c) =>
          runningNow(c.activeRunStartedAt),
        )
          ? 4000
          : false,
    });

  // When a background run finishes, pull its result into the chat history.
  // A long run re-stamps its claim each time it checkpoints into a new
  // segment, so a changed claim also means fresh work to show.
  const prevRunningRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    const running = new Map(
      (data?.conversations ?? [])
        .filter((c) => runningNow(c.activeRunStartedAt))
        .map((c) => [c.id, new Date(c.activeRunStartedAt!).getTime()]),
    );
    for (const [id, claimedAt] of prevRunningRef.current) {
      if (running.get(id) !== claimedAt) {
        void utils.trustclaw.getHistory.invalidate();
      }
    }
    prevRunningRef.current = running;
  }, [data, utils]);

  const refresh = () => {
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getInstance.invalidate();
  };

  const createConversation = trpc.trustclaw.createConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const setActive = trpc.trustclaw.setActiveConversation.useMutation({
    // Switch at once; the server pointer catches up behind it.
    onMutate: ({ id }) => {
      utils.trustclaw.getConversations.setData(undefined, (prev) =>
        prev ? { ...prev, activeConversationId: id } : prev,
      );
    },
    onError: (error) => {
      trpcToastOnError(error);
      refresh();
    },
    onSuccess: refresh,
  });
  const deleteConversation = trpc.trustclaw.deleteConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const renameConversation = trpc.trustclaw.renameConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });

  // Inline rename state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // Which conversation's "save to knowledge" dialog is open
  const [savingConvId, setSavingConvId] = useState<string | null>(null);

  const beginRename = (id: string, title: string) => {
    setRenamingId(id);
    setRenameValue(title);
  };
  const cancelRename = () => {
    setRenamingId(null);
    setRenameValue("");
  };
  const commitRename = async (id: string, original: string) => {
    const next = renameValue.trim();
    cancelRename();
    if (next && next !== original) {
      await renameConversation.mutateAsync({ id, title: next });
    }
  };

  const { data: personalityData } = trpc.trustclaw.getPersonalities.useQuery();
  const avatarKeys = new Map(
    (personalityData?.personalities ?? []).map((p) => [p.id, p.avatarKey]),
  );
  const conversations = data?.conversations ?? [];
  const activeId = data?.activeConversationId;
  const busy = createConversation.isPending || deleteConversation.isPending;
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  // Everything that isn't an agent, a room or the quick chat is History.
  const history = conversations.filter(
    (c) => !c.isAgent && !c.isQuick && c.memberIds.length === 0,
  );
  const shown = needle
    ? history.filter((c) => c.title.toLowerCase().includes(needle))
    : history;
  const [historyOpen, setHistoryOpen] = useState(false);
  const openChat = (id: string) => {
    warnIfCallEnds();
    if (id !== activeId) void setActive.mutateAsync({ id });
    onNavigate?.();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Chats | Cron toggle */}
      <div className="flex gap-1 p-2">
        <button
          type="button"
          onClick={() => setView("chats")}
          className={cn(
            "focus-visible:ring-ring/50 duration-fast ease-out-quad flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2",
            view === "chats"
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50",
          )}
        >
          Agents
        </button>
        <button
          type="button"
          onClick={() => setView("cron")}
          className={cn(
            "focus-visible:ring-ring/50 duration-fast ease-out-quad flex-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2",
            view === "cron"
              ? "bg-accent text-foreground"
              : "text-muted-foreground hover:bg-accent/50",
          )}
        >
          Scheduled
        </button>
      </div>

      {view === "chats" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="px-2 pb-2">
            <AgentRoster
              conversations={conversations}
              activeId={activeId}
              deletedAgents={data?.deletedAgents ?? 0}
              isRunning={(c) => runningNow(c.activeRunStartedAt)}
              onOpen={openChat}
              onNavigate={onNavigate}
            />
            <button
              type="button"
              onClick={() => setHistoryOpen((open) => !open)}
              aria-expanded={historyOpen}
              className="text-muted-foreground hover:bg-accent/60 focus-visible:ring-ring/50 mt-1 flex min-h-11 w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm transition-colors outline-none focus-visible:ring-2"
            >
              <span className="flex size-[34px] shrink-0 items-center justify-center">
                <Archive className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate">History</span>
              <span className="text-xs tabular-nums">{history.length}</span>
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform",
                  historyOpen && "rotate-180",
                )}
              />
            </button>
          </div>

          {historyOpen && history.length > 6 && (
            <div className="px-2 pb-2">
              <Input
                type="search"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search chats"
                aria-label="Search chats"
                className="h-9 text-sm"
              />
            </div>
          )}

          <div className={cn("px-2 pb-2", !historyOpen && "hidden")}>
            {error ? (
              <div className="px-2 py-4">
                <p className="text-muted-foreground text-xs">
                  Couldn&apos;t load chats.
                </p>
                <button
                  type="button"
                  onClick={() => void refetch()}
                  className="text-primary mt-1 text-xs hover:underline"
                >
                  Try again
                </button>
              </div>
            ) : isLoading ? (
              <ul className="space-y-1 px-1 py-1">
                {[0, 1, 2, 3].map((i) => (
                  <li key={i} className="px-1.5 py-2">
                    <Skeleton className="h-4 w-full" />
                  </li>
                ))}
              </ul>
            ) : history.length === 0 ? (
              <p className="text-muted-foreground px-2 py-4 text-xs">
                Nothing in History.
              </p>
            ) : shown.length === 0 ? (
              <p className="text-muted-foreground px-2 py-4 text-xs">
                No chats match &quot;{filter.trim()}&quot;.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {shown.map((c, index) => {
                  const group = conversationGroup(c.lastMessageAt);
                  const previous = shown[index - 1];
                  const startsGroup =
                    !previous ||
                    conversationGroup(previous.lastMessageAt) !== group;
                  // A chat with its own personality wears that face.
                  const avatarKey = c.personalityId
                    ? avatarKeys.get(c.personalityId)
                    : undefined;
                  const isActive = c.id === activeId;
                  const isRunning = runningNow(c.activeRunStartedAt);
                  const isRenaming = renamingId === c.id;

                  if (isRenaming) {
                    return (
                      <li
                        key={c.id}
                        className="flex items-center gap-1 rounded-md px-1 py-1"
                      >
                        <input
                          autoFocus
                          aria-label="Chat title"
                          value={renameValue}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => void commitRename(c.id, c.title)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter")
                              void commitRename(c.id, c.title);
                            if (e.key === "Escape") cancelRename();
                          }}
                          maxLength={100}
                          className="border-input bg-background min-w-0 flex-1 rounded border px-2 py-1 text-sm outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void commitRename(c.id, c.title)}
                          className="text-muted-foreground hover:text-foreground shrink-0 p-1 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-9"
                          aria-label="Save title"
                        >
                          <Check className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={cancelRename}
                          className="text-muted-foreground hover:text-foreground shrink-0 p-1 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-9"
                          aria-label="Cancel rename"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  }

                  return (
                    <Fragment key={c.id}>
                      {startsGroup && (
                        <li
                          role="presentation"
                          className="text-muted-foreground px-2.5 pt-3 pb-1 text-xs font-medium first:pt-1"
                        >
                          {group}
                        </li>
                      )}
                      <li
                        className={cn(
                          "group duration-fast ease-out-quad relative flex items-center rounded-lg transition-colors",
                          isActive
                            ? "bg-accent before:bg-primary before:absolute before:top-1.5 before:bottom-1.5 before:left-0 before:w-0.5 before:rounded-full"
                            : "hover:bg-accent/60",
                        )}
                      >
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (!isActive) {
                              warnIfCallEnds();
                              void setActive.mutateAsync({ id: c.id });
                            }
                            onNavigate?.();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-sm"
                        >
                          {isRunning ? (
                            <Spinner className="text-primary shrink-0" />
                          ) : c.memberIds.length > 0 ? (
                            <Users
                              className={cn(
                                "h-4 w-4 shrink-0",
                                isActive
                                  ? "text-primary"
                                  : "text-muted-foreground",
                              )}
                            />
                          ) : avatarKey !== undefined ? (
                            <span className="flex size-4 shrink-0 items-center justify-center">
                              <PersonalityAvatar
                                avatarKey={avatarKey}
                                size={18}
                              />
                            </span>
                          ) : (
                            <MessageSquare
                              className={cn(
                                "h-4 w-4 shrink-0",
                                isActive
                                  ? "text-primary"
                                  : "text-muted-foreground",
                              )}
                            />
                          )}
                          <span
                            className={cn(
                              "truncate",
                              isActive && "font-medium",
                            )}
                          >
                            {c.title}
                          </span>
                        </button>
                        <div className="md:bg-popover duration-fast ease-out-quad flex shrink-0 items-center transition-opacity md:absolute md:inset-y-1 md:right-1 md:rounded-md md:opacity-0 md:shadow-sm md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                          {memoryOn && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setSavingConvId(c.id)}
                              className="text-muted-foreground hover:text-foreground shrink-0 px-1.5 py-2 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-9"
                              aria-label="Save chat to knowledge"
                            >
                              <BookmarkPlus className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => beginRename(c.id, c.title)}
                            className="text-muted-foreground hover:text-foreground shrink-0 px-1.5 py-2 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-9"
                            aria-label="Rename chat"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <AlertDialog
                            title="Delete this chat?"
                            description="This permanently removes the conversation and its messages. This can't be undone."
                            confirmLabel="Delete"
                            onConfirm={async () => {
                              await deleteConversation.mutateAsync({
                                id: c.id,
                              });
                            }}
                            isPending={deleteConversation.isPending}
                            trigger={
                              <button
                                type="button"
                                disabled={busy}
                                className="text-muted-foreground hover:text-destructive shrink-0 px-1.5 py-2 [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-9"
                                aria-label="Delete chat"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            }
                          />
                        </div>
                      </li>
                    </Fragment>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        <CronList />
      )}

      {savingConvId && (
        <SaveToKnowledgeDialog
          conversationId={savingConvId}
          open={!!savingConvId}
          onOpenChange={(o) => {
            if (!o) setSavingConvId(null);
          }}
        />
      )}
    </div>
  );
}

function CronList() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch, hasNextPage, fetchNextPage } =
    trpc.trustclaw.getCronJobs.useInfiniteQuery(
      { limit: 20 },
      { getNextPageParam: (lastPage) => lastPage.nextCursor },
    );
  const toggle = trpc.trustclaw.toggleCronJob.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => void utils.trustclaw.getCronJobs.invalidate(),
  });

  const jobs = data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {isLoading ? (
        <div className="text-muted-foreground flex items-center gap-2 px-2 py-4 text-xs">
          <Spinner className="size-3.5" /> Loading…
        </div>
      ) : error ? (
        <div className="px-2 py-4">
          <p className="text-muted-foreground text-xs">
            Couldn&apos;t load scheduled jobs.
          </p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="text-primary mt-1 text-xs hover:underline"
          >
            Try again
          </button>
        </div>
      ) : jobs.length === 0 ? (
        <p className="text-muted-foreground px-2 py-4 text-xs">
          No scheduled jobs. Ask the agent to schedule something, or add one in
          Settings.
        </p>
      ) : (
        <ul className="space-y-1">
          {jobs.map((job) => (
            <li
              key={job.id}
              className="border-border rounded-md border p-2 text-xs"
            >
              <p className="text-foreground line-clamp-2">{job.prompt}</p>
              <div className="text-muted-foreground mt-1 flex items-center gap-1">
                <Clock className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {formatCronExpression(job.expression)}
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground truncate">
                  Next: {formatCronDate(job.nextRunAt)}
                </span>
                <Switch
                  checked={job.enabled}
                  disabled={toggle.isPending}
                  onCheckedChange={(enabled) =>
                    void toggle.mutateAsync({ jobId: job.id, enabled })
                  }
                  aria-label={job.enabled ? "Disable job" : "Enable job"}
                />
              </div>
              {job.lastError && (
                <p className="text-destructive mt-1 line-clamp-2">
                  {job.lastError}
                </p>
              )}
            </li>
          ))}
          {hasNextPage && (
            <button
              type="button"
              onClick={() => void fetchNextPage()}
              className="text-primary w-full py-2 text-xs hover:underline"
            >
              Load more
            </button>
          )}
        </ul>
      )}
    </div>
  );
}
