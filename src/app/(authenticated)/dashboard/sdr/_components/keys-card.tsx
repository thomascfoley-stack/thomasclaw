"use client";

import { zodResolver } from "@hookform/resolvers/zod";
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
import { setKeysInput } from "~/server/api/routers/sdr/setKeys.schema";
import { when } from "./sdr-format";

type Configured = RouterOutputs["sdr"]["getOverview"]["configured"];

const keysFormSchema = setKeysInput.innerType().pick({
  monacoApiKey: true,
  linearApiKey: true,
});
type KeysFormValues = z.infer<typeof keysFormSchema>;

// The SDR's own integration keys. Stored encrypted, never shown again, never
// put in a prompt. Leave a field empty to keep the stored key.
export function KeysCard({ configured }: { configured: Configured }) {
  const utils = trpc.useUtils();
  const setKeys = trpc.sdr.setKeys.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<KeysFormValues>({
    resolver: zodResolver(keysFormSchema),
    defaultValues: { monacoApiKey: undefined, linearApiKey: undefined },
  });

  const save = async (values: KeysFormValues) => {
    const input = {
      ...(values.monacoApiKey ? { monacoApiKey: values.monacoApiKey } : {}),
      ...(values.linearApiKey ? { linearApiKey: values.linearApiKey } : {}),
    };
    if (Object.keys(input).length === 0) return;
    try {
      await setKeys.mutateAsync(input);
      form.reset({ monacoApiKey: undefined, linearApiKey: undefined });
      showSuccessToast("Keys saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const clear = async (which: "monacoApiKey" | "linearApiKey") => {
    try {
      await setKeys.mutateAsync({ [which]: null });
      showSuccessToast("Key removed.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Integration keys</CardTitle>
        <CardDescription>
          Encrypted at rest and never shown again. The Monaco key must be made
          under Thomas&apos;s own Monaco login: every run checks it with get_me.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(save)} className="space-y-4">
            <FormField
              control={form.control}
              name="monacoApiKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Monaco API key</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder={configured.monacoKey ? "Set: leave empty to keep" : "Not set"}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value || undefined)}
                    />
                  </FormControl>
                  <FormDescription>
                    {configured.monacoKey ? `Saved ${when(configured.monacoKeySetAt)}.` : "Needed by every lane."}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="linearApiKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Linear API key</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="off"
                      placeholder={configured.linearKey ? "Set: leave empty to keep" : "Not set"}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value || undefined)}
                    />
                  </FormControl>
                  <FormDescription>
                    {configured.linearKey ? `Saved ${when(configured.linearKeySetAt)}.` : "Needed by SDR 3, 4 and 5."}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="min-h-11 sm:min-h-9" disabled={setKeys.isPending}>
                {setKeys.isPending ? <Spinner /> : null}
                Save keys
              </Button>
              {configured.monacoKey ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={setKeys.isPending} onClick={() => void clear("monacoApiKey")}>
                  Remove Monaco key
                </Button>
              ) : null}
              {configured.linearKey ? (
                <Button type="button" variant="outline" className="min-h-11 sm:min-h-9" disabled={setKeys.isPending} onClick={() => void clear("linearApiKey")}>
                  Remove Linear key
                </Button>
              ) : null}
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
