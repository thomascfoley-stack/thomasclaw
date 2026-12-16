"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Link2 } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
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
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import {
  addKnowledgeUrlInput,
  type AddKnowledgeUrlInput,
} from "~/server/api/routers/trustclaw/addKnowledgeUrl.schema";

// syncDaily carries a Zod default, so the raw form type differs from the
// parsed type handleSubmit delivers.
type AddKnowledgeUrlFormInput = z.input<typeof addKnowledgeUrlInput>;

export function KnowledgeUrlForm({ bucket }: { bucket: string }) {
  const utils = trpc.useUtils();
  const form = useForm<AddKnowledgeUrlFormInput, unknown, AddKnowledgeUrlInput>(
    {
      resolver: zodResolver(addKnowledgeUrlInput),
      defaultValues: { url: "", syncDaily: false },
    },
  );

  const addUrl = trpc.trustclaw.addKnowledgeUrl.useMutation({
    onSuccess: () => {
      void utils.trustclaw.getKnowledgeSources.invalidate();
      void utils.trustclaw.getHydraGraph.invalidate();
      void utils.trustclaw.getMemoryUsage.invalidate();
    },
  });

  const onSubmit = async (values: AddKnowledgeUrlInput) => {
    try {
      const source = await addUrl.mutateAsync({ ...values, bucket });
      showSuccessToast(`Added "${source.title}"`);
      if (source.error) showInfoToast(source.error);
      form.reset({ url: "", syncDaily: values.syncDaily });
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Form {...form}>
      <form
        onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
        className="space-y-2"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <FormField
            control={form.control}
            name="url"
            render={({ field }) => (
              <FormItem className="flex-1">
                <FormControl>
                  <Input
                    type="url"
                    inputMode="url"
                    placeholder="https://example.com/pricing"
                    disabled={addUrl.isPending}
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button
            type="submit"
            disabled={addUrl.isPending}
            className="h-11 sm:h-9"
          >
            {addUrl.isPending ? (
              <Spinner className="mr-2" />
            ) : (
              <Link2 className="mr-2 size-4" />
            )}
            Add link
          </Button>
        </div>
        <FormField
          control={form.control}
          name="syncDaily"
          render={({ field }) => (
            <FormItem className="flex flex-row items-center gap-2 space-y-0">
              <FormControl>
                <Switch
                  checked={field.value ?? false}
                  onCheckedChange={field.onChange}
                />
              </FormControl>
              <FormLabel className="text-muted-foreground text-xs font-normal">
                Re-fetch daily to keep it current
              </FormLabel>
            </FormItem>
          )}
        />
      </form>
    </Form>
  );
}
