"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Rocket } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import {
  launchCampaignInput,
  type LaunchCampaignInput,
} from "~/server/api/routers/sdr/launchCampaign.schema";

type Template = RouterOutputs["sdr"]["getCampaigns"]["templates"][number];

const NONE = "none";

// A new Monaco campaign from here: one template, every send routed to the
// operator, autopilot at a daily rate or supervised, active or paused from
// the start, and optionally made a lane's campaign at once. Monaco needs an
// audience to create it, so an empty seed audience is made with it; nobody
// is enrolled until a lane runs.
export function LaunchCampaignDialog({
  templates,
  disabled,
}: {
  templates: Template[];
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const launch = trpc.sdr.launchCampaign.useMutation({
    onSuccess: () => {
      void utils.sdr.getCampaigns.invalidate();
      void utils.sdr.getOverview.invalidate();
    },
  });
  const form = useForm<LaunchCampaignInput>({
    resolver: zodResolver(launchCampaignInput),
    defaultValues: {
      name: "",
      templateId: "",
      dailyRate: 15,
      startPaused: false,
      prioritized: false,
      endDate: null,
      assignTo: null,
    },
  });
  const templateId = form.watch("templateId");
  const channel = templates.find((t) => t.id === templateId)?.channel ?? null;

  const onSubmit = async (values: LaunchCampaignInput) => {
    try {
      const created = await launch.mutateAsync(values);
      showSuccessToast(
        `${created.name} is ${created.status} in Monaco${values.assignTo ? " and set on its lane" : ""}.`,
      );
      form.reset();
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="min-h-11 sm:min-h-9" disabled={disabled}>
          <Plus className="size-4" />
          New campaign
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Launch a campaign in Monaco</DialogTitle>
          <DialogDescription>
            Every send goes out as you. Nobody is enrolled until a lane points
            at it and runs, or you add an audience in Monaco.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      className="min-h-11 sm:min-h-9"
                      placeholder="Thomas Email Daily, Dec"
                      autoComplete="off"
                    />
                  </FormControl>
                  <FormDescription>
                    Unique in Monaco; the audience it starts with is named after
                    it.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="templateId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Template</FormLabel>
                  <Select
                    value={field.value || undefined}
                    onValueChange={field.onChange}
                  >
                    <FormControl>
                      <SelectTrigger className="min-h-11 sm:min-h-9">
                        <SelectValue placeholder="Pick a sequence template" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {templates.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                          {t.channel ? ` (${t.channel})` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {templates.length === 0
                      ? "Monaco listed no templates. Make one in Monaco first."
                      : "Templates are made and edited in Monaco; the SDR never changes one."}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="assignTo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Lane</FormLabel>
                  <Select
                    value={field.value ?? NONE}
                    onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                  >
                    <FormControl>
                      <SelectTrigger className="min-h-11 sm:min-h-9">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value={NONE}>Just create it</SelectItem>
                      <SelectItem
                        value="email_outbound"
                        disabled={channel === "linkedin"}
                      >
                        SDR 1 enrols here from now on (email)
                      </SelectItem>
                      <SelectItem
                        value="linkedin_outbound"
                        disabled={channel === "email"}
                      >
                        SDR 3 enrols here from now on (LinkedIn)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-2 gap-3">
              <FormField
                control={form.control}
                name="dailyRate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Autopilot, sends a day</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={100}
                        className="min-h-11 sm:min-h-9"
                        placeholder="Supervised"
                        value={field.value ?? ""}
                        onChange={(e) =>
                          field.onChange(
                            e.target.value === ""
                              ? null
                              : Number(e.target.value),
                          )
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      Empty: you approve each send in Monaco.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="endDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Stops enrolling on</FormLabel>
                    <FormControl>
                      <Input
                        type="date"
                        className="min-h-11 sm:min-h-9"
                        value={field.value ?? ""}
                        onChange={(e) => field.onChange(e.target.value || null)}
                      />
                    </FormControl>
                    <FormDescription>Optional.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="space-y-2">
              <FormField
                control={form.control}
                name="startPaused"
                render={({ field }) => (
                  <FormItem className="flex min-h-11 items-center gap-2 space-y-0 sm:min-h-9">
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={(v) => field.onChange(v === true)}
                      />
                    </FormControl>
                    <FormLabel className="font-normal">
                      Start paused (lanes can still enrol; Monaco holds the
                      sends)
                    </FormLabel>
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="prioritized"
                render={({ field }) => (
                  <FormItem className="flex min-h-11 items-center gap-2 space-y-0 sm:min-h-9">
                    <FormControl>
                      <Checkbox
                        checked={field.value}
                        onCheckedChange={(v) => field.onChange(v === true)}
                      />
                    </FormControl>
                    <FormLabel className="font-normal">
                      Prioritise over other campaigns in Monaco&apos;s queue
                    </FormLabel>
                  </FormItem>
                )}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-11 sm:min-h-9"
                disabled={launch.isPending || templates.length === 0}
              >
                {launch.isPending ? <Spinner /> : <Rocket className="size-4" />}
                Launch
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
