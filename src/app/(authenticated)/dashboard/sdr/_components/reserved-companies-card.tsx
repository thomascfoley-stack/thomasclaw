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
  FormField,
  FormItem,
  FormMessage,
} from "~/components/ui/form";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { updateSettingsInput } from "~/server/api/routers/sdr/updateSettings.schema";

const reservedFormSchema = z.object({ text: z.string().max(20_000) });
type ReservedFormValues = z.infer<typeof reservedFormSchema>;

function parseList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Companies other people own (Nishkarsh's list from the project guide):
// SDR 3 passes their cards over without screening them.
export function ReservedCompaniesCard({ companies }: { companies: string[] }) {
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateSettings.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<ReservedFormValues>({
    resolver: zodResolver(reservedFormSchema),
    defaultValues: { text: companies.join("\n") },
  });

  const onSubmit = async (values: ReservedFormValues) => {
    const parsed = updateSettingsInput.shape.reservedCompanies.safeParse(parseList(values.text));
    if (!parsed.success) {
      form.setError("text", { message: "One company per line, at most 500, 120 characters each." });
      return;
    }
    try {
      await update.mutateAsync({ reservedCompanies: parsed.data ?? [] });
      showSuccessToast("Saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Companies other people own</CardTitle>
        <CardDescription>
          One per line. LinkedIn outbound passes these cards over. Seeded from
          the project guide&apos;s list for Nishkarsh.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
            <FormField
              control={form.control}
              name="text"
              render={({ field }) => (
                <FormItem>
                  <FormControl>
                    <Textarea {...field} rows={8} aria-label="Reserved companies" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={update.isPending || !form.formState.isDirty}>
              {update.isPending ? <Spinner /> : null}
              Save list
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
