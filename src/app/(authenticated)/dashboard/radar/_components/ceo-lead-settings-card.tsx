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
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { updateSettingsInput } from "~/server/api/routers/radar/updateSettings.schema";

type RadarSettings = RouterOutputs["radar"]["getSettings"]["settings"];

const ceoLeadSettingsFormSchema = updateSettingsInput
  .pick({
    corroborationWindowDays: true,
    digMaxItemsPerProfile: true,
    digCooldownDays: true,
    maxDigsPerScan: true,
    digBudgetUsd: true,
  })
  .required();
type CeoLeadSettingsFormValues = z.infer<typeof ceoLeadSettingsFormSchema>;

const FIELDS: ReadonlyArray<{
  name: keyof CeoLeadSettingsFormValues;
  label: string;
  hint: string;
  step: number;
}> = [
  {
    name: "corroborationWindowDays",
    label: "Rep look-back (days)",
    hint: "Another rep of the same competitor must have engaged there within this many days.",
    step: 1,
  },
  {
    name: "digMaxItemsPerProfile",
    label: "Dig items per rep",
    hint: "Likes and comments pulled per rep in a dig (posts from the last 3 months).",
    step: 1,
  },
  {
    name: "digCooldownDays",
    label: "Dig cooldown (days)",
    hint: "At most one dig per competitor and account in this period.",
    step: 1,
  },
  {
    name: "maxDigsPerScan",
    label: "Digs per scan",
    hint: "Competitors dug per scan; the rest wait for the next scan (0 turns digs off).",
    step: 1,
  },
  {
    name: "digBudgetUsd",
    label: "Dig budget per scan (USD)",
    hint: "Worst-case dig spend per scan, also inside the monthly budget.",
    step: 0.5,
  },
];

function formValuesOf(s: RadarSettings): CeoLeadSettingsFormValues {
  return {
    corroborationWindowDays: s.corroborationWindowDays,
    digMaxItemsPerProfile: s.digMaxItemsPerProfile,
    digCooldownDays: s.digCooldownDays,
    maxDigsPerScan: s.maxDigsPerScan,
    digBudgetUsd: s.digBudgetUsd,
  };
}

export function CeoLeadSettingsCard({ settings }: { settings: RadarSettings }) {
  const utils = trpc.useUtils();
  const updateSettings = trpc.radar.updateSettings.useMutation({
    onSuccess: () => void utils.radar.getSettings.invalidate(),
  });
  const form = useForm({
    resolver: zodResolver(ceoLeadSettingsFormSchema),
    values: formValuesOf(settings),
  });

  const onSubmit = async (values: CeoLeadSettingsFormValues) => {
    try {
      await updateSettings.mutateAsync(values);
      showSuccessToast("CEO lead settings saved");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">CEO leads and digs</CardTitle>
        <CardDescription>
          A competitor CEO&apos;s engagement opens a lead. It turns Super only
          when another rep of that competitor engaged there too; Radar digs into
          the competitor&apos;s reps to check.
        </CardDescription>
      </CardHeader>
      <CardContent>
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
            <Button
              type="submit"
              disabled={updateSettings.isPending || !form.formState.isDirty}
            >
              {updateSettings.isPending && <Spinner />}
              Save
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
