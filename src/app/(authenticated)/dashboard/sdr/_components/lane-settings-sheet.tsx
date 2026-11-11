"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Settings2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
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
import { Separator } from "~/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "~/components/ui/sheet";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import {
  cronFromForm,
  formScheduleOf,
  laneSettingsFormSchema,
  type LaneSettingsFormValues,
} from "./lane-settings.schema";
import { ScheduleFields } from "./schedule-fields";
import { num, parseList } from "./sdr-format";

type Overview = RouterOutputs["sdr"]["getOverview"];
type Lane = Overview["lanes"][number];

type NumberField = Exclude<
  keyof LaneSettingsFormValues,
  | "scheduleMode"
  | "schedule"
  | "cron"
  | "tokenBudget"
  | "titlesPrimary"
  | "titlesSecondary"
>;

function NumberSetting({
  form,
  name,
  label,
  fallback,
  max,
  min = 0,
  help,
}: {
  form: ReturnType<typeof useForm<LaneSettingsFormValues>>;
  name: NumberField;
  label: string;
  fallback: number | null;
  max: number;
  min?: number;
  help?: string;
}) {
  return (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{label}</FormLabel>
          <FormControl>
            <Input
              type="number"
              inputMode="numeric"
              min={min}
              max={max}
              className="min-h-11 sm:min-h-9"
              placeholder={fallback === null ? "" : `${fallback} (default)`}
              value={field.value ?? ""}
              onChange={(e) =>
                field.onChange(
                  e.target.value === "" ? null : Number(e.target.value),
                )
              }
            />
          </FormControl>
          {help ? <FormDescription>{help}</FormDescription> : null}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

// Everything one lane runs with, in one sheet: its schedule, caps,
// screening windows, title filters and safety limits. Empty means the code
// default; every number is clamped on the server (SDR_LIMITS).
export function LaneSettingsSheet({
  lane,
  overview,
}: {
  lane: Lane;
  overview: Overview;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateLane.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const limits = overview.limits;
  const d = lane.defaults;
  const outbound =
    lane.lane === "email_outbound" || lane.lane === "linkedin_outbound";
  const email = lane.lane === "email_outbound";
  const linkedin = lane.lane === "linkedin_outbound";
  const watch = lane.lane === "reply_watch";

  const form = useForm<LaneSettingsFormValues>({
    resolver: zodResolver(laneSettingsFormSchema),
    defaultValues: {
      ...formScheduleOf(lane.effective.cron),
      cron: lane.effective.cron,
      tokenBudget: lane.tokenBudget,
      titlesPrimary: lane.stored.titlesPrimary.join("\n"),
      titlesSecondary: lane.stored.titlesSecondary.join("\n"),
      catchUpMinutes: lane.stored.catchUpMinutes,
      perRun: lane.stored.perRun,
      perDay: lane.stored.perDay,
      cooldownDays: lane.stored.cooldownDays,
      maxScreened: lane.stored.maxScreened,
      lookbackDays: lane.stored.lookbackDays,
      autoPauseAfter: lane.stored.autoPauseAfter,
    },
  });

  const onSubmit = async (values: LaneSettingsFormValues) => {
    try {
      await update.mutateAsync({
        lane: lane.lane,
        cron: cronFromForm(values, d.cron),
        catchUpMinutes: values.catchUpMinutes,
        perRun: values.perRun,
        perDay: values.perDay,
        cooldownDays: values.cooldownDays,
        maxScreened: values.maxScreened,
        lookbackDays: values.lookbackDays,
        autoPauseAfter: values.autoPauseAfter,
        tokenBudget: values.tokenBudget,
        titlesPrimary: parseList(values.titlesPrimary),
        titlesSecondary: parseList(values.titlesSecondary),
      });
      showSuccessToast(`${lane.label} settings saved.`);
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" className="min-h-11 sm:min-h-9">
          <Settings2 className="size-4" />
          Settings
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>
            {lane.label}: {lane.title}
          </SheetTitle>
          <SheetDescription>
            Empty fields keep the code default. Every number is capped by the
            code: at most {limits.perRunMax} a run and {limits.perDayMax} a day.
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-5 px-4 pb-4"
          >
            <ScheduleFields control={form.control} />
            <NumberSetting
              form={form}
              name="catchUpMinutes"
              label="Backstop catch-up, minutes"
              fallback={d.catchUpMinutes}
              max={limits.catchUpMinutesMax}
              help="How long after a missed slot the daily backstop still runs it."
            />

            {outbound ? (
              <>
                <Separator />
                <h3 className="text-sm font-medium">Caps</h3>
                <div className="grid grid-cols-2 gap-3">
                  <NumberSetting
                    form={form}
                    name="perRun"
                    label="A run"
                    fallback={d.perRun}
                    max={limits.perRunMax}
                  />
                  <NumberSetting
                    form={form}
                    name="perDay"
                    label="A day"
                    fallback={email ? null : d.perDay}
                    max={limits.perDayMax}
                    help={
                      email
                        ? "Empty: the email ramp under Settings decides."
                        : undefined
                    }
                  />
                </div>
                <Separator />
                <h3 className="text-sm font-medium">Screening</h3>
                <NumberSetting
                  form={form}
                  name="cooldownDays"
                  label={
                    email
                      ? "Skip an account contacted in the last, days"
                      : "Skip an account contacted in the last, days"
                  }
                  fallback={d.cooldownDays}
                  max={limits.cooldownDaysMax}
                />
                {linkedin ? (
                  <NumberSetting
                    form={form}
                    name="maxScreened"
                    label="Cards screened a run, at most"
                    fallback={d.maxScreened}
                    max={limits.maxScreenedMax}
                    min={1}
                    help="Each screened card gets an SDR note, so this bounds Linear writes."
                  />
                ) : null}
                <FormField
                  control={form.control}
                  name="titlesPrimary"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {email ? "Titles, first pass" : "Target titles, exact"}
                      </FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={5}
                          className="max-h-40 overflow-y-auto text-sm"
                          placeholder={d.titlesPrimary.join("\n")}
                        />
                      </FormControl>
                      <FormDescription>
                        One per line. Empty keeps the defaults shown.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="titlesSecondary"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {email
                          ? "Titles, wider second pass"
                          : "Closest equivalents"}
                      </FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          rows={4}
                          className="max-h-40 overflow-y-auto text-sm"
                          placeholder={d.titlesSecondary.join("\n")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            ) : null}

            {watch ? (
              <>
                <Separator />
                <NumberSetting
                  form={form}
                  name="lookbackDays"
                  label="Look back, days"
                  fallback={d.lookbackDays}
                  max={limits.lookbackDaysMax}
                  min={1}
                  help="Sequences started, answered or booked, and meetings created, within this many days."
                />
              </>
            ) : null}

            <Separator />
            <h3 className="text-sm font-medium">Safety</h3>
            <NumberSetting
              form={form}
              name="autoPauseAfter"
              label="Pause itself after, failed runs in a row"
              fallback={d.autoPauseAfter}
              max={limits.autoPauseAfterMax}
              min={1}
            />
            <FormField
              control={form.control}
              name="tokenBudget"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Token budget a run</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={limits.tokenBudgetMax}
                      step={10_000}
                      className="min-h-11 sm:min-h-9"
                      value={field.value}
                      onChange={(e) => field.onChange(Number(e.target.value))}
                    />
                  </FormControl>
                  <FormDescription>
                    A run stops, blocked, before a model call would cross it.
                    Now {num(field.value)}
                    {watch
                      ? "; only this lane calls a model."
                      : "; this lane calls no model."}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <SheetFooter className="px-0">
              <Button
                type="submit"
                className="min-h-11 sm:min-h-9"
                disabled={update.isPending}
              >
                {update.isPending ? <Spinner /> : null}
                Save
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
            </SheetFooter>
          </form>
        </Form>
      </SheetContent>
    </Sheet>
  );
}
