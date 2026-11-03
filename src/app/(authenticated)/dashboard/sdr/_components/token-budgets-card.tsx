"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { updateSettingsInput } from "~/server/api/routers/sdr/updateSettings.schema";

type Lane = RouterOutputs["sdr"]["getOverview"]["lanes"][number];

const budgetsFormSchema = z.object({
  budgets: updateSettingsInput.shape.tokenBudgets.unwrap(),
});
type BudgetsFormValues = z.infer<typeof budgetsFormSchema>;

// Per-run token ceilings. The calibration point is the old prompt-job
// outbound run (about 1.2M); a run that would cross its budget stops,
// blocked. Only the reply watch calls a model.
export function TokenBudgetsCard({ lanes }: { lanes: Lane[] }) {
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateSettings.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<BudgetsFormValues>({
    resolver: zodResolver(budgetsFormSchema),
    defaultValues: {
      budgets: lanes.map((l) => ({ lane: l.lane, tokenBudget: l.tokenBudget })),
    },
  });

  const onSubmit = async (values: BudgetsFormValues) => {
    try {
      await update.mutateAsync({ tokenBudgets: values.budgets });
      showSuccessToast("Saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Token budget per run</CardTitle>
        <CardDescription>
          A run stops, blocked, before a model call would cross it. The old
          prompt-job outbound run used about 1.2M tokens; these lanes are code
          and only the reply watch reads replies with a model.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
            {lanes.map((lane, i) => (
              <FormField
                key={lane.lane}
                control={form.control}
                name={`budgets.${i}.tokenBudget`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {lane.label}: {lane.title}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={10000}
                        value={field.value}
                        onChange={(e) => field.onChange(Number(e.target.value))}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={update.isPending || !form.formState.isDirty}>
              {update.isPending ? <Spinner /> : null}
              Save budgets
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
