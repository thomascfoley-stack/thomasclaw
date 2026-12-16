"use client";

import { CustomModelsSettingsSkeleton } from "./custom-models-settings.skeleton";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Boxes, CheckCircle2, KeyRound, Trash2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Badge } from "~/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorDisplay } from "~/components/core/error-display";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  addCustomModelInput,
  type AddCustomModelInput,
} from "~/server/api/routers/trustclaw/addCustomModel.schema";
import { modelAfterDelete } from "~/server/api/routers/trustclaw/deleteCustomModel.fallback";
import { Spinner } from "~/components/ui/spinner";
import { UnsavedHint } from "./unsaved-hint";

// The form error for a name the provider doesn't list, or that can't be checked
// without a key (addCustomModel).
const UNLISTED = "unlisted";

export function CustomModelsSettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getCustomModels.useQuery();
  const models = data?.models ?? [];
  const { data: instanceData } = trpc.trustclaw.getInstance.useQuery();
  const { data: claudeKey } = trpc.trustclaw.getAnthropicKeyStatus.useQuery();
  const claudeHasKey = !!claudeKey?.hasKey || !!claudeKey?.companyKey;

  const deleteNote = (model: (typeof models)[number]) => {
    const removes = "This removes the model and its saved key.";
    if (!claudeKey || instanceData?.instance?.anthropicModel !== model.modelId)
      return removes;
    const others = models.filter((m) => m !== model);
    const next = claudeHasKey
      ? "Claude"
      : modelAfterDelete(others, claudeHasKey)?.label;
    return next
      ? `${removes} Your agent uses it now and will switch to ${next}.`
      : `${removes} Your agent uses it now and no other model has a key, so chat stops until you add one.`;
  };

  const form = useForm<AddCustomModelInput>({
    resolver: zodResolver(addCustomModelInput),
    defaultValues: { modelId: "" },
  });

  const invalidate = () => {
    void utils.trustclaw.getCustomModels.invalidate();
    void utils.trustclaw.getInstance.invalidate();
    void utils.trustclaw.getClaudeModels.invalidate();
  };

  const addModel = trpc.trustclaw.addCustomModel.useMutation({
    onSuccess: () => {
      showSuccessToast("Custom model saved");
      form.reset({ modelId: "" });
      invalidate();
    },
    onError: (error) => {
      if (error.data?.code !== "UNPROCESSABLE_CONTENT") {
        trpcToastOnError(error);
        return;
      }
      form.setError("modelId", { type: UNLISTED, message: error.message });
    },
  });

  const deleteModel = trpc.trustclaw.deleteCustomModel.useMutation({
    onSuccess: () => {
      showSuccessToast("Custom model removed");
      invalidate();
    },
    onError: trpcToastOnError,
  });

  const isBusy = addModel.isPending || deleteModel.isPending;

  const onSubmit = async (values: AddCustomModelInput) => {
    try {
      await addModel.mutateAsync(values);
    } catch {
      // onError already surfaced the failure.
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Boxes className="h-4 w-4" /> Custom models
        </CardTitle>
        <CardDescription>
          Add any <code>provider/model</code> id, for example{" "}
          <code>deepseek/deepseek-v4-pro</code> or{" "}
          <code>openrouter/moonshotai/kimi-k3</code>, with that provider&apos;s
          API key. It then shows up in the model pickers. Works with OpenAI,
          Anthropic, Google, DeepSeek, Moonshot, OpenRouter, Groq, Together,
          xAI, and Fireworks.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <CustomModelsSettingsSkeleton />
        ) : error ? (
          <ErrorDisplay
            message="Failed to load custom models"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : models.length > 0 ? (
          <ul className="space-y-2">
            {models.map((m) => (
              <li
                key={m.id}
                className="border-border bg-muted/30 flex items-center justify-between gap-3 rounded-md border px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">
                      {m.label}
                    </span>
                    {m.hasKey ? (
                      <Badge variant="secondary" className="gap-1">
                        <KeyRound className="h-3 w-3" /> Own key
                      </Badge>
                    ) : m.provider === "anthropic" &&
                      (claudeHasKey || !claudeKey) ? (
                      <Badge variant="secondary" className="gap-1">
                        <KeyRound className="h-3 w-3" />{" "}
                        {claudeKey?.companyKey ?? "Your Anthropic"} key
                      </Badge>
                    ) : (
                      <Badge variant="destructive">Needs key</Badge>
                    )}
                  </div>
                  <span className="text-muted-foreground block truncate font-mono text-xs">
                    {m.modelId}
                    {m.maskedKey ? ` · ${m.maskedKey}` : ""}
                  </span>
                </div>
                <AlertDialog
                  title={`Delete "${m.label}"?`}
                  description={deleteNote(m)}
                  confirmLabel="Delete model"
                  onConfirm={async () => {
                    await deleteModel.mutateAsync({ id: m.id });
                  }}
                  isPending={deleteModel.isPending}
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive h-11 w-11 shrink-0 sm:h-8 sm:w-8"
                      disabled={addModel.isPending}
                      aria-label={`Delete ${m.label}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        ) : null}

        <Form {...form}>
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-3 border-t pt-4"
          >
            <div className="grid items-start gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="modelId"
                render={({ field, fieldState }) => (
                  <FormItem>
                    <FormLabel>Model id</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="openai/gpt-5.5"
                        disabled={isBusy}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                    {fieldState.error?.type === UNLISTED && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="justify-self-start"
                        disabled={isBusy}
                        onClick={() =>
                          void form.handleSubmit((values) =>
                            onSubmit({ ...values, anyway: true }),
                          )()
                        }
                      >
                        Add it anyway
                      </Button>
                    )}
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="label"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Label (optional)</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="GPT-5.5"
                        maxLength={60}
                        disabled={isBusy}
                        {...field}
                        value={field.value ?? ""}
                        onChange={(e) =>
                          field.onChange(e.target.value || undefined)
                        }
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <FormField
              control={form.control}
              name="providerApiKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Provider API key</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder="sk-…"
                      disabled={isBusy}
                      {...field}
                      value={field.value ?? ""}
                      onChange={(e) =>
                        field.onChange(e.target.value || undefined)
                      }
                    />
                  </FormControl>
                  <FormDescription className="text-xs">
                    Needed to run the model. Leave it empty only for{" "}
                    <code>anthropic/…</code> ids, which use your Anthropic key.
                    We check the key and the model name with the provider before
                    saving. The key is stored encrypted.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                disabled={isBusy || !form.formState.isDirty}
              >
                {addModel.isPending ? (
                  <>
                    <Spinner className="mr-2" /> Validating…
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="mr-2 h-4 w-4" /> Add model
                  </>
                )}
              </Button>
              <UnsavedHint
                show={form.formState.isDirty && !addModel.isPending}
              />
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
