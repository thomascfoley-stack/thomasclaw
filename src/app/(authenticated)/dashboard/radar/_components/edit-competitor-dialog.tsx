"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Save } from "lucide-react";
import { z } from "zod";
import type { RouterOutputs } from "~/clients/trpc";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { Textarea } from "~/components/ui/textarea";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { updateCompetitorInput } from "~/server/api/routers/radar/updateCompetitor.schema";
import { CategoryPicker } from "./category-picker";
import { joinAliases, splitAliases } from "./competitor-form-fields";

type Competitor = RouterOutputs["radar"]["getCompetitors"]["competitors"][number];

const formSchema = updateCompetitorInput
  .pick({ name: true, notes: true, categoryIds: true })
  .extend({ aliases: z.string().max(400) });
type FormValues = z.infer<typeof formSchema>;

export function EditCompetitorDialog({
  competitor,
  open,
  onOpenChange,
}: {
  competitor: Competitor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const utils = trpc.useUtils();
  const updateCompetitor = trpc.radar.updateCompetitor.useMutation({
    onSuccess: () => {
      void utils.radar.getCompetitors.invalidate();
      void utils.radar.getReps.invalidate();
    },
  });
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    values: {
      name: competitor.name,
      aliases: joinAliases(
        competitor.aliases.filter((a) => a !== competitor.name.toLowerCase()),
      ),
      notes: competitor.notes ?? "",
      categoryIds: competitor.categories.map((c) => c.id),
    },
  });

  const onSubmit = async (values: FormValues) => {
    try {
      await updateCompetitor.mutateAsync({
        competitorId: competitor.id,
        name: values.name,
        aliases: splitAliases(values.aliases),
        notes: values.notes,
        categoryIds: values.categoryIds,
      });
      showSuccessToast(`Saved ${values.name}.`);
      onOpenChange(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{`Edit ${competitor.name}`}</DialogTitle>
          <DialogDescription>
            {`LinkedIn page: ${competitor.linkedinUniversalName}. The page cannot change; add a new competitor for a different page.`}
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input autoComplete="off" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="aliases"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Aliases</FormLabel>
                  <FormControl>
                    <Input autoComplete="off" {...field} />
                  </FormControl>
                  <FormDescription>
                    Comma-separated. The name itself is always matched.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="categoryIds"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="edit-competitor-categories">
                    Categories
                  </FormLabel>
                  <FormControl>
                    <CategoryPicker
                      id="edit-competitor-categories"
                      value={field.value}
                      onChange={field.onChange}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Notes</FormLabel>
                  <FormControl>
                    <Textarea rows={3} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={updateCompetitor.isPending}>
                {updateCompetitor.isPending ? <Spinner /> : <Save />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
