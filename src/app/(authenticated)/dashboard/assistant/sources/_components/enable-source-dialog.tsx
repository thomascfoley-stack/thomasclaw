"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import type { SourceKind } from "~/server/assistant/sources/kinds";
import {
  ALL_TIME_BACKFILL,
  backfillLabel,
} from "~/server/assistant/sources/sources.schema";
import {
  enableSourceFormInput,
  splitEntries,
  type EnableSourceFormInput,
} from "./enable-source-dialog.schema";
import { SlackChannelPicker } from "./slack-channel-picker";

const BACKFILL_OPTIONS = [ALL_TIME_BACKFILL, 7, 14, 30, 90] as const;

export function EnableSourceDialog({
  connectedAccountId,
  kind,
  label,
  toolkitSlug,
  disabled,
}: {
  connectedAccountId: string;
  kind: SourceKind;
  label: string;
  toolkitSlug: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const isGmail = toolkitSlug === "gmail";
  const isSlack = kind === "slack_channel_history";
  const form = useForm<EnableSourceFormInput>({
    resolver: zodResolver(enableSourceFormInput),
    defaultValues: {
      backfillDays: ALL_TIME_BACKFILL,
      labels: isGmail ? "CATEGORY_PROMOTIONS\nCATEGORY_SOCIAL" : "",
      senders: "",
      channels: [],
      allConversations: isSlack,
    },
  });
  const enable = trpc.assistant.sources.enable.useMutation({
    onSuccess: () => {
      void utils.assistant.sources.list.invalidate();
      void utils.assistant.sources.inventory.invalidate();
    },
  });

  const onSubmit = async (values: EnableSourceFormInput) => {
    const everything = isSlack && values.allConversations;
    if (isSlack && !everything && values.channels.length === 0) {
      form.setError("channels", { message: "Pick at least one channel." });
      return;
    }
    try {
      await enable.mutateAsync({
        connectedAccountId,
        kind,
        backfillDays: values.backfillDays,
        exclusions: {
          labels: splitEntries(values.labels),
          senders: splitEntries(values.senders),
          channels: isSlack && !everything ? values.channels : [],
          ...(everything ? { allConversations: true } : {}),
        },
      });
      showSuccessToast(
        `${label} is now monitored. The first sync has started.`,
      );
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="min-h-9" disabled={disabled}>
          <Plus aria-hidden="true" className="size-4" />
          Enable
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Monitor {label}</DialogTitle>
          <DialogDescription>
            A historical import runs first, then each sync reads only what
            changed. A long import keeps going in the background until it is
            done. You can pause or remove it at any time.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="backfillDays"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Import history</FormLabel>
                  <Select
                    value={String(field.value)}
                    onValueChange={(value) => field.onChange(Number(value))}
                  >
                    <FormControl>
                      <SelectTrigger className="min-h-11 sm:min-h-9">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {BACKFILL_OPTIONS.map((days) => (
                        <SelectItem key={days} value={String(days)}>
                          {backfillLabel(days)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            {isGmail ? (
              <>
                <FormField
                  control={form.control}
                  name="labels"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Skip labels</FormLabel>
                      <FormControl>
                        <Textarea rows={3} {...field} />
                      </FormControl>
                      <FormDescription>
                        One Gmail label per line. Spam, trash and drafts are
                        always skipped.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="senders"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Skip senders</FormLabel>
                      <FormControl>
                        <Textarea
                          rows={3}
                          placeholder={"newsletters@example.com\nexample.org"}
                          {...field}
                        />
                      </FormControl>
                      <FormDescription>
                        Addresses or domains, one per line.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            ) : null}
            {isSlack ? (
              <FormField
                control={form.control}
                name="allConversations"
                render={({ field }) => (
                  <FormItem className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <FormLabel>All conversations</FormLabel>
                      <FormDescription>
                        Every channel, private channel, group DM and DM this
                        connection can read. A source with direct messages stays
                        private.
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            ) : null}
            {isSlack && !form.watch("allConversations") ? (
              <FormField
                control={form.control}
                name="channels"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Channels</FormLabel>
                    <FormControl>
                      <SlackChannelPicker
                        connectedAccountId={connectedAccountId}
                        value={field.value}
                        onChange={field.onChange}
                      />
                    </FormControl>
                    <FormDescription>
                      Only these channels are read.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ) : null}
            <DialogFooter>
              <Button
                type="submit"
                className="min-h-11 w-full sm:min-h-9 sm:w-auto"
                disabled={enable.isPending}
              >
                {enable.isPending ? <Spinner className="mr-2" /> : null}
                Start monitoring
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
