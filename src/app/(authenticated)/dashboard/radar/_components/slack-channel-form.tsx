"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { updateSettingsInput } from "~/server/api/routers/radar/updateSettings.schema";

const slackChannelFormSchema = updateSettingsInput
  .pick({ slackChannelId: true, slackChannelLabel: true })
  .required();
type SlackChannelFormValues = z.infer<typeof slackChannelFormSchema>;

export function SlackChannelForm({
  channelId,
  channelLabel,
}: {
  channelId: string;
  channelLabel: string;
}) {
  const utils = trpc.useUtils();
  const updateSettings = trpc.radar.updateSettings.useMutation({
    onSuccess: () => {
      void utils.radar.getSettings.invalidate();
      void utils.radar.getSummary.invalidate();
    },
  });
  const form = useForm({
    resolver: zodResolver(slackChannelFormSchema),
    values: { slackChannelId: channelId, slackChannelLabel: channelLabel },
  });

  const onSubmit = async (values: SlackChannelFormValues) => {
    try {
      await updateSettings.mutateAsync(values);
      showSuccessToast(`Radar now posts to ${values.slackChannelLabel}`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Form {...form}>
      <form
        onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
        className="space-y-3"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <FormField
            control={form.control}
            name="slackChannelId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Channel id</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="C0123456789"
                    className="font-mono"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="slackChannelLabel"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Channel name</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="off"
                    placeholder="#competitor-radar"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={updateSettings.isPending || !form.formState.isDirty}
        >
          {updateSettings.isPending && <Spinner />}
          Save channel
        </Button>
      </form>
    </Form>
  );
}
