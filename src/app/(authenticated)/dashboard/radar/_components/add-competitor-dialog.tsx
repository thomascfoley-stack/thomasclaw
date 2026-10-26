"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus } from "lucide-react";
import { z } from "zod";
import { trpc } from "~/clients/trpc";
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
import { Textarea } from "~/components/ui/textarea";
import {
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { addCompetitorInput } from "~/server/api/routers/radar/addCompetitor.schema";
import { CategoryPicker } from "./category-picker";
import { splitAliases } from "./competitor-form-fields";

// The dialog's own shape: aliases as one text field, mapped onto
// addCompetitorInput on submit.
const formSchema = addCompetitorInput
  .pick({ linkedinUrl: true, name: true, notes: true })
  .extend({
    aliases: z.string().max(400),
    // No default here: react-hook-form wants input and output to agree.
    categoryIds: z.array(z.string().min(1)).max(20),
  });
type FormValues = z.infer<typeof formSchema>;

const EMPTY: FormValues = {
  linkedinUrl: "",
  name: "",
  aliases: "",
  notes: "",
  categoryIds: [],
};

export function AddCompetitorDialog() {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const addCompetitor = trpc.radar.addCompetitor.useMutation({
    onSuccess: () => {
      void utils.radar.getCompetitors.invalidate();
      void utils.radar.getReps.invalidate();
      void utils.radar.getSummary.invalidate();
    },
  });
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY,
  });

  const onSubmit = async (values: FormValues) => {
    try {
      const result = await addCompetitor.mutateAsync({
        linkedinUrl: values.linkedinUrl,
        name: values.name?.trim() ? values.name.trim() : undefined,
        aliases: splitAliases(values.aliases),
        notes: values.notes?.trim() ? values.notes.trim() : undefined,
        categoryIds: values.categoryIds,
        refreshRoster: true,
      });
      const verb = result.kind === "resumed" ? "Resumed" : "Added";
      if (result.roster?.status === "started") {
        showSuccessToast(
          `${verb} ${result.name}. Finding its reps now; they appear in 5 to 20 minutes.`,
        );
      } else {
        showSuccessToast(`${verb} ${result.name}.`);
        if (result.roster) {
          showInfoToast(
            `Roster scan not started: ${result.roster.message} Use "Refresh roster" on its row later.`,
          );
        }
      }
      form.reset(EMPTY);
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) form.reset(EMPTY);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus />
          Add competitor
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add competitor</DialogTitle>
          <DialogDescription>
            Radar scans the company page for sales-facing people (AEs, SDRs,
            sales leaders, solutions engineers, CEOs and founders) and keeps
            the list current every week.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="linkedinUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>LinkedIn company page</FormLabel>
                  <FormControl>
                    <Input
                      type="url"
                      inputMode="url"
                      autoComplete="off"
                      placeholder="https://www.linkedin.com/company/pinecone-io"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name (optional)</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      placeholder="Defaults to the page name"
                      {...field}
                      value={field.value ?? ""}
                    />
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
                  <FormLabel>Aliases (optional)</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      placeholder="milvus, zilliz cloud"
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Other names the company goes by, comma-separated. Used to
                    recognise its people and posts.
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
                  <FormLabel htmlFor="add-competitor-categories">
                    Categories (optional)
                  </FormLabel>
                  <FormControl>
                    <CategoryPicker
                      id="add-competitor-categories"
                      value={field.value}
                      onChange={field.onChange}
                    />
                  </FormControl>
                  <FormDescription>
                    &ldquo;Memory Company&rdquo;, &ldquo;Graph Database&rdquo;,
                    ... Type to create one.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Notes (optional)</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={2}
                      placeholder="Why this competitor matters"
                      {...field}
                      value={field.value ?? ""}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={addCompetitor.isPending}>
                {addCompetitor.isPending ? <Spinner /> : <Plus />}
                Add and find reps
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
