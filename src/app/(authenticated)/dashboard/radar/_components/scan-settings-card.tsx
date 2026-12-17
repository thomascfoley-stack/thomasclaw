"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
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
import { Input } from "~/components/ui/input";
import { Progress } from "~/components/ui/progress";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { updateSettingsInput } from "~/server/api/routers/radar/updateSettings.schema";
import { barWidthPct, formatUsd } from "./radar-format";

type RadarSettings = RouterOutputs["radar"]["getSettings"]["settings"];

const scanSettingsFormSchema = updateSettingsInput
  .pick({
    activityMaxItemsPerProfile: true,
    activityBatchSize: true,
    scanBudgetUsd: true,
    rosterBudgetUsd: true,
    monthlyBudgetUsd: true,
    enrichMaxPersonsPerScan: true,
    publishMaxAgeHours: true,
  })
  .required();
type ScanSettingsFormValues = z.infer<typeof scanSettingsFormSchema>;

const FIELDS: ReadonlyArray<{
  name: keyof ScanSettingsFormValues;
  label: string;
  hint: string;
  step: number;
}> = [
  {
    name: "activityMaxItemsPerProfile",
    label: "Items per profile",
    hint: "Likes and comments fetched per rep per scan (1 to 50).",
    step: 1,
  },
  {
    name: "activityBatchSize",
    label: "Profiles per run",
    hint: "Reps sent to one Apify run (10 to 100).",
    step: 1,
  },
  {
    name: "scanBudgetUsd",
    label: "Scan budget (USD)",
    hint: "Items per profile scale down, then low-priority reps are skipped.",
    step: 0.5,
  },
  {
    name: "rosterBudgetUsd",
    label: "Roster budget (USD)",
    hint: "Worst case per roster refresh, about $2.25 per competitor; over it the refresh is skipped.",
    step: 1,
  },
  {
    name: "monthlyBudgetUsd",
    label: "Monthly budget (USD)",
    hint: "Scans are skipped once the month's spend reaches it.",
    step: 1,
  },
  {
    name: "enrichMaxPersonsPerScan",
    label: "Author lookups per scan",
    hint: "Profile enrichments of new post authors (0 turns it off).",
    step: 1,
  },
  {
    name: "publishMaxAgeHours",
    label: "Publish max age (hours)",
    hint: "Older unpublished signals are skipped instead of posted.",
    step: 1,
  },
];

function formValuesOf(s: RadarSettings): ScanSettingsFormValues {
  return {
    activityMaxItemsPerProfile: s.activityMaxItemsPerProfile,
    activityBatchSize: s.activityBatchSize,
    scanBudgetUsd: s.scanBudgetUsd,
    rosterBudgetUsd: s.rosterBudgetUsd,
    monthlyBudgetUsd: s.monthlyBudgetUsd,
    enrichMaxPersonsPerScan: s.enrichMaxPersonsPerScan,
    publishMaxAgeHours: s.publishMaxAgeHours,
  };
}

export function ScanSettingsCard({
  settings,
  monthToDateUsd,
  apifyConfigured,
}: {
  settings: RadarSettings;
  monthToDateUsd: number;
  apifyConfigured: boolean;
}) {
  const utils = trpc.useUtils();
  const updateSettings = trpc.radar.updateSettings.useMutation({
    onSuccess: () => void utils.radar.getSettings.invalidate(),
  });
  const form = useForm({
    resolver: zodResolver(scanSettingsFormSchema),
    values: formValuesOf(settings),
  });

  const onSubmit = async (values: ScanSettingsFormValues) => {
    try {
      await updateSettings.mutateAsync(values);
      showSuccessToast("Scan settings saved");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Scans and budget</CardTitle>
        <CardDescription>
          {apifyConfigured
            ? "Applies from the next scan."
            : "The Apify token is missing: scans are off until it is set."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="text-muted-foreground">Spent this month</span>
            <span className="tabular-nums">
              {`${formatUsd(monthToDateUsd)} of ${formatUsd(settings.monthlyBudgetUsd)}`}
            </span>
          </div>
          <Progress
            value={barWidthPct(monthToDateUsd, settings.monthlyBudgetUsd)}
            aria-label="Month-to-date Apify spend"
          />
        </div>

        <Form {...form}>
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {FIELDS.map((f) => (
                <FormField
                  key={f.name}
                  control={form.control}
                  name={f.name}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{f.label}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="decimal"
                          step={f.step}
                          name={field.name}
                          ref={field.ref}
                          onBlur={field.onBlur}
                          value={Number.isNaN(field.value) ? "" : field.value}
                          onChange={(e) =>
                            field.onChange(e.target.valueAsNumber)
                          }
                        />
                      </FormControl>
                      <FormDescription className="text-xs">
                        {f.hint}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="submit"
                disabled={updateSettings.isPending || !form.formState.isDirty}
              >
                {updateSettings.isPending && <Spinner />}
                Save
              </Button>
              {settings.updatedByEmail && (
                <p className="text-muted-foreground text-xs">
                  {`Last changed by ${settings.updatedByEmail}`}
                </p>
              )}
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
