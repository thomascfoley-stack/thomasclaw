"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { useFieldArray, useForm } from "react-hook-form";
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
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { updateSettingsInput } from "~/server/api/routers/sdr/updateSettings.schema";

type Ramp = RouterOutputs["sdr"]["getOverview"]["settings"]["emailRamp"];

// The default ramp's first step: in force from the beginning of time.
const START = "0000-01-01";

const rampFormSchema = z.object({
  steps: updateSettingsInput.shape.emailRamp.unwrap().unwrap(),
});
type RampFormValues = z.infer<typeof rampFormSchema>;

// The email lane's daily cap by date: each step takes effect on its date
// and holds until the next. A flat cap on SDR 1's own settings overrides it.
export function EmailRampCard({
  ramp,
  isDefault,
  ptDate,
  max,
}: {
  ramp: Ramp;
  isDefault: boolean;
  ptDate: string;
  max: number;
}) {
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateSettings.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<RampFormValues>({
    resolver: zodResolver(rampFormSchema),
    defaultValues: { steps: ramp },
  });
  const steps = useFieldArray({ control: form.control, name: "steps" });
  const today =
    [...ramp].filter((s) => s.from <= ptDate).at(-1)?.cap ?? ramp[0]?.cap;

  const save = async (values: RampFormValues) => {
    try {
      await update.mutateAsync({ emailRamp: values.steps });
      showSuccessToast("Ramp saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const reset = async () => {
    try {
      await update.mutateAsync({ emailRamp: null });
      showSuccessToast("Ramp back to the default.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Email ramp</CardTitle>
        <CardDescription>
          SDR 1&apos;s daily cap by date, warming the mailbox: today it is{" "}
          {today}. Each step holds until the next one&apos;s date. At most {max}{" "}
          a day.
          {isDefault ? " This is the code default." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(save)} className="space-y-3">
            <div className="space-y-2">
              {steps.fields.map((step, i) => (
                <div key={step.id} className="flex items-start gap-2">
                  <FormField
                    control={form.control}
                    name={`steps.${i}.from`}
                    render={({ field }) => (
                      <FormItem className="flex-1">
                        <FormControl>
                          {field.value === START ? (
                            <Input
                              readOnly
                              className="min-h-11 sm:min-h-9"
                              aria-label="From date"
                              value="From the start"
                            />
                          ) : (
                            <Input
                              type="date"
                              className="min-h-11 sm:min-h-9"
                              aria-label="From date"
                              {...field}
                            />
                          )}
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name={`steps.${i}.cap`}
                    render={({ field }) => (
                      <FormItem className="w-24">
                        <FormControl>
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={max}
                            className="min-h-11 sm:min-h-9"
                            aria-label="Cap a day"
                            value={field.value}
                            onChange={(e) =>
                              field.onChange(Number(e.target.value))
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 sm:size-9"
                    aria-label="Remove step"
                    disabled={steps.fields.length <= 1}
                    onClick={() => steps.remove(i)}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={() => steps.append({ from: ptDate, cap: today ?? 20 })}
              >
                <Plus className="size-4" />
                Add step
              </Button>
              <Button
                type="submit"
                className="min-h-11 sm:min-h-9"
                disabled={update.isPending || !form.formState.isDirty}
              >
                {update.isPending ? <Spinner /> : null}
                Save ramp
              </Button>
              {!isDefault ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 sm:min-h-9"
                  disabled={update.isPending}
                  onClick={() => void reset()}
                >
                  Back to default
                </Button>
              ) : null}
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
