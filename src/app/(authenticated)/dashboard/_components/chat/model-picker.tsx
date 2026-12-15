"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, KeyRound } from "lucide-react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { DEFAULT_MODEL } from "~/server/api/routers/trustclaw/createInstance.schema";
import { ModelPickerRowsSkeleton } from "./model-picker.skeleton";

type ListedModel =
  RouterOutputs["trustclaw"]["getClaudeModels"]["models"][number];

// Short trigger label, e.g. "Opus 4.8" / "gpt-4o".
function shortLabel(
  modelId: string,
  claudeModels: ListedModel[],
  companyModels: ListedModel[],
  customModels: { modelId: string; label: string }[],
): string {
  // One of the free models that are gone, so nothing is picked.
  if (modelId.startsWith("house/")) return "Pick a model";
  const preset = claudeModels.find((m) => m.value === modelId);
  if (preset) return preset.label.replace(/^Claude /, "");
  const listed =
    companyModels.find((m) => m.value === modelId) ??
    customModels.find((m) => m.modelId === modelId);
  if (listed) return listed.label;
  return modelId.includes("/") ? (modelId.split("/")[1] ?? modelId) : modelId;
}

// Cursor-style inline model switcher that lives at the bottom of the chat bar.
export function ModelPicker() {
  const utils = trpc.useUtils();
  const {
    data: instanceData,
    error: instanceError,
    refetch: refetchInstance,
  } = trpc.trustclaw.getInstance.useQuery();
  const {
    data: customData,
    error: customError,
    refetch: refetchCustom,
  } = trpc.trustclaw.getCustomModels.useQuery();
  const {
    data: claudeData,
    isLoading: claudeLoading,
    error: claudeError,
    refetch: refetchClaude,
  } = trpc.trustclaw.getClaudeModels.useQuery();
  // Company models: empty for anyone who isn't a company member.
  const {
    data: companyData,
    error: companyError,
    refetch: refetchCompany,
  } = trpc.trustclaw.getCompanyModels.useQuery();
  const current = instanceData?.instance?.anthropicModel ?? DEFAULT_MODEL;
  const customModels = customData?.models ?? [];
  const claudeModels = claudeData?.models ?? [];
  const companyModels = companyData?.models ?? [];
  // Set to Claude without a Claude key: nothing answers until one is added.
  const noKey =
    !!claudeData && !claudeData.keySource && !current.includes("/");
  const [open, setOpen] = useState(false);
  // A failed fetch would otherwise show the default model as selected and an
  // empty Custom section - indistinguishable from having none.
  const loadError = instanceError ?? customError ?? claudeError ?? companyError;

  const updateSettings = trpc.trustclaw.updateSettings.useMutation({
    // Cold-starting the heavy tRPC function can 503 at the Vercel edge even
    // though the write commits server-side. updateSettings is idempotent, so
    // retry transient 5xx to self-heal instead of showing a false error +
    // reverting the picker.
    retry: (failureCount, error) => {
      if (failureCount >= 3) return false;
      const status = error.data?.httpStatus;
      return status === undefined || status >= 500;
    },
    retryDelay: (attempt) => Math.min(500 * 2 ** attempt, 2000),
    onError: trpcToastOnError,
    onSettled: () => {
      void utils.trustclaw.getInstance.invalidate();
    },
  });

  const selectModel = async (modelId: string) => {
    setOpen(false);
    if (modelId === current) return;
    // Cancel any in-flight refetch so it can't clobber the optimistic value.
    await utils.trustclaw.getInstance.cancel();
    // Optimistic: flip the displayed model instantly, like Cursor.
    utils.trustclaw.getInstance.setData(undefined, (prev) =>
      prev?.instance
        ? { ...prev, instance: { ...prev.instance, anthropicModel: modelId } }
        : prev,
    );
    void updateSettings.mutateAsync({ anthropicModel: modelId });
  };

  const rowClass = (active: boolean) =>
    cn(
      "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-fast ease-out-quad",
      "hover:bg-accent focus-visible:bg-accent focus-visible:ring-ring/50 outline-none focus-visible:ring-2",
      active && "bg-accent/60",
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground h-7 gap-1 rounded-lg px-2 text-xs font-medium"
        >
          {noKey
            ? "Add an AI key"
            : shortLabel(current, claudeModels, companyModels, customModels)}
          <ChevronDown className="size-3 opacity-60" />
        </Button>
      </PopoverTrigger>
      {/* Customs can outgrow the viewport - cap the height and scroll instead
          of clipping. */}
      <PopoverContent
        align="start"
        side="top"
        className="max-h-[min(60vh,480px)] w-64 overflow-y-auto p-1"
      >
        {loadError && (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs">
            <span className="text-destructive">Couldn&apos;t load models.</span>
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => {
                if (instanceError) void refetchInstance();
                if (customError) void refetchCustom();
                if (claudeError) void refetchClaude();
                if (companyError) void refetchCompany();
              }}
            >
              Try again
            </button>
          </div>
        )}
        {claudeModels.length > 0 && (
          <div className="text-muted-foreground px-2 py-1.5 text-xs font-semibold">
            {claudeData?.keyLabel
              ? `Claude · ${claudeData.keyLabel}`
              : "Claude · needs a key"}
          </div>
        )}
        {claudeLoading && <ModelPickerRowsSkeleton />}
        {claudeModels.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => void selectModel(m.value)}
            className={rowClass(current === m.value)}
          >
            <Check
              className={cn(
                "size-4 shrink-0",
                current === m.value ? "text-primary opacity-100" : "opacity-0",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{m.label}</span>
              <span className="text-muted-foreground block text-xs">
                {m.description}
              </span>
            </span>
            <span className="text-muted-foreground text-xs">{m.cost}</span>
          </button>
        ))}

        {companyData?.company && companyModels.length > 0 && (
          <>
            <div className="text-muted-foreground mt-1 px-2 py-1.5 text-xs font-semibold">
              On the {companyData.company} key
            </div>
            {companyModels.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => void selectModel(m.value)}
                className={rowClass(current === m.value)}
              >
                <Check
                  className={cn(
                    "size-4 shrink-0",
                    current === m.value
                      ? "text-primary opacity-100"
                      : "opacity-0",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{m.label}</span>
                  <span className="text-muted-foreground block text-xs">
                    {m.description}
                  </span>
                </span>
                <span className="text-muted-foreground text-xs">{m.cost}</span>
              </button>
            ))}
          </>
        )}

        {customModels.length > 0 && (
          <>
            <div className="text-muted-foreground mt-1 px-2 py-1.5 text-xs font-semibold">
              Your other models
            </div>
            {customModels.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => void selectModel(m.modelId)}
                className={rowClass(current === m.modelId)}
              >
                <Check
                  className={cn(
                    "size-4 shrink-0",
                    current === m.modelId
                      ? "text-primary opacity-100"
                      : "opacity-0",
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{m.label}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {m.modelId}
                  </span>
                </span>
              </button>
            ))}
          </>
        )}

        <Link
          href="/dashboard/settings?tab=models#ai-key"
          onClick={() => setOpen(false)}
          className={cn(rowClass(false), "mt-1 border-t")}
        >
          <KeyRound className="size-4 shrink-0" />
          <span className="font-medium">Add an AI key</span>
        </Link>
      </PopoverContent>
    </Popover>
  );
}
