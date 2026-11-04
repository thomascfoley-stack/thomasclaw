"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Zap } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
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
import { Spinner } from "~/components/ui/spinner";
import { runLaneNowInput } from "~/server/api/routers/sdr/runLaneNow.schema";

type Lane = RouterOutputs["sdr"]["getOverview"]["lanes"][number];

const liveRunFormSchema = runLaneNowInput.pick({ limitOverride: true });
type LiveRunFormValues = z.infer<typeof liveRunFormSchema>;

const OUTBOUND = new Set(["email_outbound", "linkedin_outbound"]);

// A live run outside the schedule: the canary. It writes for real, under
// the same daily caps; outbound lanes take a smaller per-run limit.
export function LiveRunDialog({
  lane,
  disabled,
  hint,
}: {
  lane: Lane;
  disabled: boolean;
  hint: string | null;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const runNow = trpc.sdr.runLaneNow.useMutation({
    onSuccess: () => {
      void utils.sdr.getOverview.invalidate();
      void utils.sdr.getRuns.invalidate();
    },
  });
  const outbound = OUTBOUND.has(lane.lane);
  const form = useForm<LiveRunFormValues>({
    resolver: zodResolver(liveRunFormSchema),
    defaultValues: { limitOverride: outbound ? 1 : null },
  });

  const onSubmit = async (values: LiveRunFormValues) => {
    try {
      await runNow.mutateAsync({
        lane: lane.lane,
        mode: "live",
        limitOverride: outbound ? (values.limitOverride ?? null) : null,
      });
      showSuccessToast("Live run started. Its report appears under Runs.");
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          className="min-h-11 sm:min-h-9"
          disabled={disabled}
          title={hint ?? "Writes to Monaco and Linear now"}
        >
          <Zap className="size-4" />
          Live run
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Live run: {lane.title}</DialogTitle>
          <DialogDescription>
            This writes to Monaco and Linear now, even while the lane is paused,
            under the same daily caps.
            {outbound
              ? " Monaco messages the people it enrols from its queue."
              : ""}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {outbound ? (
              <FormField
                control={form.control}
                name="limitOverride"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>People to enrol at most</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={10}
                        className="min-h-11 sm:min-h-9"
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
                      A canary uses 1 or 2. Empty means the lane&apos;s normal
                      limit ({lane.effective.perRun}).
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ) : null}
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
                disabled={runNow.isPending}
              >
                {runNow.isPending ? <Spinner /> : <Zap className="size-4" />}
                Start live run
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
