"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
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
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { updateSettingsInput } from "~/server/api/routers/sdr/updateSettings.schema";
import { parseList } from "./sdr-format";

const listsFormSchema = z.object({
  reserved: z.string().max(20_000),
  competitors: z.string().max(20_000),
});
type ListsFormValues = z.infer<typeof listsFormSchema>;

const LIST_ERROR = "One company per line, at most 500, 120 characters each.";

// Two company lists the outbound lanes screen by: companies other people
// own (SDR 3 passes their cards over) and competitors (SDR 1 never emails
// anyone there).
export function CompanyListsCard({
  reserved,
  competitors,
}: {
  reserved: string[];
  competitors: string[];
}) {
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateSettings.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<ListsFormValues>({
    resolver: zodResolver(listsFormSchema),
    defaultValues: {
      reserved: reserved.join("\n"),
      competitors: competitors.join("\n"),
    },
  });

  const onSubmit = async (values: ListsFormValues) => {
    const r = updateSettingsInput.shape.reservedCompanies.safeParse(
      parseList(values.reserved),
    );
    const c = updateSettingsInput.shape.competitorCompanies.safeParse(
      parseList(values.competitors),
    );
    if (!r.success) form.setError("reserved", { message: LIST_ERROR });
    if (!c.success) form.setError("competitors", { message: LIST_ERROR });
    if (!r.success || !c.success) return;
    try {
      await update.mutateAsync({
        reservedCompanies: r.data ?? [],
        competitorCompanies: c.data ?? [],
      });
      form.reset(values);
      showSuccessToast("Lists saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Company lists</CardTitle>
        <CardDescription>
          One company per line. Matched by name, ignoring suffixes like Inc or
          Labs.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="reserved"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Companies other people own</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={6}
                      className="max-h-48 overflow-y-auto text-sm"
                      aria-label="Reserved companies"
                    />
                  </FormControl>
                  <FormDescription>
                    SDR 3 passes their cards over. Seeded from the project
                    guide&apos;s list for Nishkarsh.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="competitors"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Competitors</FormLabel>
                  <FormControl>
                    <Textarea
                      {...field}
                      rows={5}
                      className="max-h-48 overflow-y-auto text-sm"
                      aria-label="Competitor companies"
                    />
                  </FormControl>
                  <FormDescription>
                    SDR 1 never emails anyone at these.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button
              type="submit"
              className="min-h-11 sm:min-h-9"
              disabled={update.isPending || !form.formState.isDirty}
            >
              {update.isPending ? <Spinner /> : null}
              Save lists
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
