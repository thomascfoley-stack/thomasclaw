"use client";

import { useState } from "react";
import { Brain, Pencil, Trash2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  showInfoToast,
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "~/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import dayjs from "~/lib/dayjs";
import {
  MEMORY_TEXT_MAX,
  type AssistantMemoryItem,
} from "~/server/assistant/memory/memory.schema";

// Save, recall, correct and forget against HydraDB, each on an explicit
// click. Correct and forget act on the exact id of the item the user picked
// from a recall; after either, the same recall runs again so what is shown
// is what HydraDB holds now, never a stale copy.
export function MemoryCard() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const save = trpc.assistant.saveMemory.useMutation({
    onError: trpcToastOnError,
  });
  const recall = trpc.assistant.recallMemories.useMutation({
    onError: trpcToastOnError,
  });
  const correct = trpc.assistant.correctMemory.useMutation({
    onError: trpcToastOnError,
  });
  const forget = trpc.assistant.forgetMemory.useMutation({
    onError: trpcToastOnError,
  });
  const busy =
    save.isPending || recall.isPending || correct.isPending || forget.isPending;

  const rerun = async () => {
    if (recall.data) {
      await recall.mutateAsync({ query: recall.data.query, limit: 5 });
    }
  };

  return (
    <Card role="region" aria-labelledby="memory-heading">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="memory-heading"
            className="flex items-center gap-2 font-semibold"
          >
            <Brain aria-hidden="true" className="size-4" />
            Memory
          </h2>
          <Badge variant="secondary">HydraDB · explicit only</Badge>
        </div>
        <CardDescription>
          Remember something in your own words, look it up, fix it or forget it.
          Nothing here is saved or recalled automatically, and chat is
          unchanged.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form
          className="space-y-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!draft.trim()) return;
            const { item, verification } = await save.mutateAsync({
              text: draft,
            });
            if (verification.status === "verified") {
              showSuccessToast(`Saved as ${item.id} and confirmed on recall`);
            } else {
              showInfoToast(
                `Saved as ${item.id}. ${verification.notice ?? ""}`.trim(),
              );
            }
            setDraft("");
            await rerun();
          }}
        >
          <Label htmlFor="memory-save">Remember</Label>
          <Textarea
            id="memory-save"
            value={draft}
            rows={3}
            maxLength={MEMORY_TEXT_MAX}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="A fact, preference or decision worth keeping."
          />
          <Button
            type="submit"
            className="min-h-11"
            disabled={busy || draft.trim().length === 0}
          >
            {save.isPending ? "Saving…" : "Save to memory"}
          </Button>
        </form>

        <form
          className="space-y-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!query.trim()) return;
            await recall.mutateAsync({ query, limit: 5 });
          }}
        >
          <Label htmlFor="memory-recall">Recall</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="memory-recall"
              value={query}
              maxLength={500}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="What do I remember about…"
            />
            <Button
              type="submit"
              variant="outline"
              className="min-h-11"
              disabled={busy || query.trim().length === 0}
            >
              {recall.isPending ? "Recalling…" : "Recall"}
            </Button>
          </div>
        </form>

        {recall.isPending && !recall.data ? (
          <p role="status" className="text-muted-foreground text-sm">
            <Spinner className="mr-2 inline" />
            Asking HydraDB…
          </p>
        ) : recall.data ? (
          <section aria-label="Recalled memories" className="space-y-3">
            <p className="text-muted-foreground text-sm">
              {recall.data.items.length === 0
                ? "Nothing recalled for that. "
                : `${recall.data.items.length} recalled for “${recall.data.query}”. `}
              Checked {dayjs(recall.data.recalledAt).format("h:mm:ss A")}.
              {recall.data.unbound > 0 &&
                ` ${recall.data.unbound} hit${recall.data.unbound === 1 ? "" : "s"} without an id left out.`}
            </p>
            <ul className="space-y-2">
              {recall.data.items.map((item) => (
                <MemoryRow
                  key={item.id}
                  item={item}
                  busy={busy}
                  onCorrect={async (text) => {
                    const { verification } = await correct.mutateAsync({
                      id: item.id,
                      text,
                      previousText: item.text,
                      confirm: true,
                    });
                    if (verification.status === "verified") {
                      showSuccessToast(
                        "Corrected; the next recall returned the new text and no copy of the old one",
                      );
                    } else {
                      showInfoToast(
                        `Corrected, but not confirmed: ${verification.notice ?? verification.status}`,
                      );
                    }
                    await rerun();
                  }}
                  onForget={async () => {
                    const { verification } = await forget.mutateAsync({
                      id: item.id,
                      text: item.text,
                      confirm: true,
                    });
                    if (verification.status === "gone") {
                      showSuccessToast(
                        "Forgotten; the next recall and the graph returned nothing for it",
                      );
                    } else {
                      showInfoToast(
                        `Forgotten, but not confirmed: ${verification.notice ?? verification.status}`,
                      );
                    }
                    await rerun();
                  }}
                />
              ))}
            </ul>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}

function MemoryRow({
  item,
  busy,
  onCorrect,
  onForget,
}: {
  item: AssistantMemoryItem;
  busy: boolean;
  onCorrect: (text: string) => Promise<void>;
  onForget: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(item.text);
  const preview =
    item.text.length > 120 ? `${item.text.slice(0, 120)}…` : item.text;

  return (
    <li className="border-border bg-card flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm break-words">{item.text}</p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="secondary" className="capitalize">
            {item.bucket}
          </Badge>
          {item.provenance ? (
            <span className="text-muted-foreground">
              Saved by you here
              {item.provenance.correctedAt
                ? `, corrected ${dayjs(item.provenance.correctedAt).fromNow()}`
                : ` ${dayjs(item.provenance.authorizedAt).fromNow()}`}
            </span>
          ) : (
            <Badge variant="outline">Provenance unknown</Badge>
          )}
          <span className="text-muted-foreground font-mono break-all">
            {item.id}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 gap-1">
        <Dialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) setText(item.text);
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-11 sm:size-8"
              disabled={busy}
              aria-label={`Correct memory ${item.id}`}
            >
              <Pencil className="size-4" />
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Correct this memory</DialogTitle>
              <DialogDescription className="font-mono break-all">
                {item.id}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-4"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!text.trim()) return;
                await onCorrect(text);
                setOpen(false);
              }}
            >
              <Textarea
                aria-label="Corrected text"
                value={text}
                rows={4}
                maxLength={MEMORY_TEXT_MAX}
                onChange={(event) => setText(event.target.value)}
              />
              <DialogFooter>
                <Button
                  type="submit"
                  className="min-h-11"
                  disabled={busy || text.trim().length === 0}
                >
                  Replace this memory
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <AlertDialog
          title="Forget this memory?"
          description={`“${preview}” (${item.id}) will be deleted from HydraDB. This can’t be undone.`}
          confirmLabel="Forget"
          onConfirm={onForget}
          isPending={busy}
          trigger={
            <Button
              variant="ghost"
              size="icon"
              className="text-muted-foreground hover:text-destructive size-11 sm:size-8"
              disabled={busy}
              aria-label={`Forget memory ${item.id}`}
            >
              <Trash2 className="size-4" />
            </Button>
          }
        />
      </div>
    </li>
  );
}
