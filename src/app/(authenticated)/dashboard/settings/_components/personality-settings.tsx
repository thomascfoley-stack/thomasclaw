"use client";

import { PersonalitySettingsSkeleton } from "./personality-settings.skeleton";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Pencil, Plus, Trash2, Drama } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { usePendingIds } from "./use-pending-ids";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "~/components/ui/form";
import { cn } from "~/lib/utils";
import {
  showSuccessToast,
  showTrpcErrorToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  PersonalityAvatar,
  PERSONALITY_AVATARS,
} from "~/app/_components/personality-avatar";
import { DEFAULT_AVATAR_KEY } from "~/app/_components/personality-avatars-data";
import {
  STARTER_PERSONALITIES,
  buildPersonaPrompt,
  type StarterPersonality,
} from "~/server/api/routers/trustclaw/personalities";
import {
  createPersonalityInput,
  type CreatePersonalityInput,
} from "~/server/api/routers/trustclaw/createPersonality.schema";
import type { RouterOutputs } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";

type Personality =
  RouterOutputs["trustclaw"]["getPersonalities"]["personalities"][number];

function randomAvatarKey(): string {
  const i = Math.floor(Math.random() * PERSONALITY_AVATARS.length);
  return PERSONALITY_AVATARS[i]?.key ?? DEFAULT_AVATAR_KEY;
}

export function PersonalitySettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getPersonalities.useQuery();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Personality | null>(null);

  const form = useForm<CreatePersonalityInput>({
    resolver: zodResolver(createPersonalityInput),
    defaultValues: { name: "", prompt: "", avatarKey: DEFAULT_AVATAR_KEY },
  });
  const avatarKey = form.watch("avatarKey") ?? DEFAULT_AVATAR_KEY;

  const invalidate = () => void utils.trustclaw.getPersonalities.invalidate();

  const createMutation = trpc.trustclaw.createPersonality.useMutation({
    onSuccess: invalidate,
  });
  const updateMutation = trpc.trustclaw.updatePersonality.useMutation({
    onSuccess: invalidate,
  });
  const deleting = usePendingIds();
  const deleteMutation = trpc.trustclaw.deletePersonality.useMutation({
    onMutate: ({ id }) => deleting.start(id),
    onError: trpcToastOnError,
    onSuccess: () => {
      showSuccessToast("Personality deleted");
      invalidate();
    },
    onSettled: (_data, _error, vars) => deleting.stop(vars.id),
  });
  const setActiveMutation = trpc.trustclaw.updateSettings.useMutation({
    onError: trpcToastOnError,
    onSuccess: (_data, vars) => {
      const name = data?.personalities.find(
        (p) => p.id === vars.activePersonalityId,
      )?.name;
      showSuccessToast(name ? `Now using ${name}` : "Personality updated");
      invalidate();
    },
  });

  const openCreate = () => {
    setEditing(null);
    form.reset({ name: "", prompt: "", avatarKey: randomAvatarKey() });
    setDialogOpen(true);
  };

  const openEdit = (personality: Personality) => {
    setEditing(personality);
    form.reset({
      name: personality.name,
      prompt: personality.prompt,
      avatarKey: personality.avatarKey ?? DEFAULT_AVATAR_KEY,
    });
    setDialogOpen(true);
  };

  // Prefill the create form from a starter template. Everything stays editable -
  // this just seeds name/avatar/prompt. Names are unique per instance, so
  // de-dupe against existing ones up front ("Dad" -> "Dad 2") to avoid a save
  // failure. buildPersonaPrompt() wraps the voice with the shared guardrails.
  const applyTemplate = (t: StarterPersonality) => {
    const taken = new Set(
      (data?.personalities ?? []).map((p) => p.name.trim().toLowerCase()),
    );
    let candidate: string = t.name;
    for (let i = 2; taken.has(candidate.toLowerCase()) && i < 100; i++) {
      candidate = `${t.name} ${i}`;
    }
    form.reset({
      name: candidate,
      prompt: buildPersonaPrompt(t.voice),
      avatarKey: t.avatarKey,
    });
  };

  const onSubmit = async (values: CreatePersonalityInput) => {
    try {
      if (editing) {
        await updateMutation.mutateAsync({
          id: editing.id,
          name: values.name,
          prompt: values.prompt,
          avatarKey: values.avatarKey,
          emoji: null,
        });
        showSuccessToast("Personality updated");
      } else {
        await createMutation.mutateAsync(values);
        showSuccessToast("Personality created");
      }
      setDialogOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const saving = createMutation.isPending || updateMutation.isPending;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Drama className="h-4 w-4" /> Personalities
          </CardTitle>
          <CardDescription>
            How your agent talks. Pick one here or switch from the chat header
            at any time.
          </CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="h-11 shrink-0 sm:h-8"
          onClick={openCreate}
        >
          <Plus className="h-4 w-4" /> New
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <PersonalitySettingsSkeleton />
        ) : error ? (
          <ErrorDisplay
            message="Failed to load personalities"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : !data || data.personalities.length === 0 ? (
          <EmptyState
            icon={Drama}
            title="No personalities yet"
            description="Create one to give your agent a swappable voice."
            action={
              <Button size="sm" variant="outline" onClick={openCreate}>
                <Plus className="h-4 w-4" /> New personality
              </Button>
            }
          />
        ) : (
          <ul className="space-y-2">
            {data.personalities.map((personality) => {
              const isActive = personality.id === data.activePersonalityId;
              return (
                <li
                  key={personality.id}
                  className="border-border bg-card flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <PersonalityAvatar
                        avatarKey={personality.avatarKey}
                        size={28}
                      />
                      <span className="text-foreground truncate text-sm font-medium">
                        {personality.name}
                      </span>
                      {personality.isPreset && (
                        <Badge variant="secondary">Preset</Badge>
                      )}
                      {isActive && <Badge>Active</Badge>}
                    </div>
                    <p className="text-muted-foreground mt-1 line-clamp-2 text-xs">
                      {/* Without the prompt's own heading. */}
                      {personality.prompt.replace(/^#+ .*\n+/, "")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center justify-end gap-1">
                    {!isActive && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-11 sm:h-8"
                        disabled={setActiveMutation.isPending}
                        onClick={() =>
                          void setActiveMutation.mutateAsync({
                            activePersonalityId: personality.id,
                          })
                        }
                      >
                        {setActiveMutation.isPending &&
                        setActiveMutation.variables?.activePersonalityId ===
                          personality.id ? (
                          <Spinner />
                        ) : (
                          <Check className="h-4 w-4" />
                        )}{" "}
                        Use
                      </Button>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-11 w-11 sm:h-8 sm:w-8"
                      aria-label={`Edit ${personality.name}`}
                      onClick={() => openEdit(personality)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <AlertDialog
                      title={`Delete "${personality.name}"?`}
                      description={
                        isActive
                          ? "This is the active personality, so your agent goes back to its default voice. This can't be undone."
                          : "This can't be undone."
                      }
                      confirmLabel="Delete personality"
                      onConfirm={async () => {
                        await deleteMutation.mutateAsync({
                          id: personality.id,
                        });
                      }}
                      isPending={deleting.ids.has(personality.id)}
                      trigger={
                        <Button
                          size="icon"
                          variant="ghost"
                          className="text-destructive h-11 w-11 sm:h-8 sm:w-8"
                          aria-label={`Delete ${personality.name}`}
                          disabled={deleting.ids.has(personality.id)}
                        >
                          {deleting.ids.has(personality.id) ? (
                            <Spinner />
                          ) : (
                            <Trash2 className="h-4 w-4" />
                          )}
                        </Button>
                      }
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit personality" : "New personality"}
            </DialogTitle>
            <DialogDescription>
              The prompt defines the agent&apos;s voice. Safety boundaries are
              always enforced regardless of personality.
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            {/* min-w-0: the template row scrolls instead of stretching the
                form past the dialog. */}
            <form
              className="min-w-0"
              onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            >
              <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
                {!editing && (
                  <div className="space-y-1.5">
                    <p className="text-muted-foreground text-xs font-medium">
                      Start from a template{" "}
                      <span className="font-normal">
                        (optional - edit anything after)
                      </span>
                    </p>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {STARTER_PERSONALITIES.map((t) => (
                        <button
                          key={t.key}
                          type="button"
                          title={t.blurb}
                          onClick={() => applyTemplate(t)}
                          className="border-border hover:border-primary/50 hover:bg-accent duration-fast ease-out-quad flex w-28 shrink-0 flex-col items-center gap-1 rounded-md border p-2 text-center transition-colors"
                        >
                          <PersonalityAvatar
                            avatarKey={t.avatarKey}
                            size={32}
                            fallback={false}
                          />
                          <span className="text-foreground text-xs leading-tight font-medium">
                            {t.name}
                          </span>
                          <span className="text-muted-foreground text-2xs line-clamp-2 leading-tight">
                            {t.blurb}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-start gap-3">
                  <PersonalityAvatar avatarKey={avatarKey} size={44} />
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <FormControl>
                          <Input
                            placeholder="Name (e.g. Acme Corp, Unhinged)"
                            aria-label="Personality name"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-muted-foreground text-xs font-medium">
                    Avatar
                  </p>
                  <div className="grid max-h-60 grid-cols-5 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-8 md:grid-cols-10">
                    {PERSONALITY_AVATARS.map((a) => (
                      <button
                        key={a.key}
                        type="button"
                        title={a.label}
                        aria-label={a.label}
                        onClick={() =>
                          form.setValue("avatarKey", a.key, {
                            shouldDirty: true,
                          })
                        }
                        className={cn(
                          "duration-fast ease-out-quad hover:bg-accent flex items-center justify-center rounded-md p-1 transition-colors",
                          avatarKey === a.key && "bg-accent ring-ring ring-2",
                        )}
                      >
                        <PersonalityAvatar
                          avatarKey={a.key}
                          size={30}
                          fallback={false}
                        />
                      </button>
                    ))}
                  </div>
                </div>
                <FormField
                  control={form.control}
                  name="prompt"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <Textarea
                          placeholder="Describe how the agent should talk and behave..."
                          aria-label="Personality prompt"
                          rows={9}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <DialogFooter className="mt-4">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDialogOpen(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Spinner className="mr-2" />}
                  {editing ? "Save" : "Create"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
