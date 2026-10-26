"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { UserPlus } from "lucide-react";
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
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import {
  addRepInput,
  type AddRepInput,
} from "~/server/api/routers/radar/addRep.schema";

function blankToUndefined(v: string | undefined): string | undefined {
  const t = v?.trim();
  if (!t) return undefined;
  return t;
}

export function AddRepDialog({
  competitors,
  defaultCompetitorSlug,
}: {
  // Active competitors from getCompetitors (the table, not config.ts).
  competitors: ReadonlyArray<{ slug: string; name: string }>;
  defaultCompetitorSlug?: string;
}) {
  const [open, setOpen] = useState(false);
  const utils = trpc.useUtils();
  const addRep = trpc.radar.addRep.useMutation({
    onSuccess: () => {
      void utils.radar.getReps.invalidate();
      void utils.radar.getRepEvents.invalidate();
    },
  });
  const form = useForm({
    resolver: zodResolver(addRepInput),
    defaultValues: {
      linkedinUrl: "",
      competitorSlug: defaultCompetitorSlug ?? competitors[0]?.slug ?? "",
      name: "",
      title: "",
    },
  });

  const onSubmit = async (values: AddRepInput) => {
    try {
      await addRep.mutateAsync({
        ...values,
        linkedinUrl: values.linkedinUrl.trim(),
        name: blankToUndefined(values.name),
        title: blankToUndefined(values.title),
      });
      showSuccessToast(
        `Added ${blankToUndefined(values.name) ?? "the rep"}. They are pinned; their first scan is a baseline.`,
      );
      form.reset();
      setOpen(false);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          form.reset({
            linkedinUrl: "",
            competitorSlug:
              defaultCompetitorSlug ?? competitors[0]?.slug ?? "",
            name: "",
            title: "",
          });
        }
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <UserPlus />
          Add rep
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add rep by LinkedIn URL</DialogTitle>
          <DialogDescription>
            Added reps are pinned: the roster refresh never removes them unless
            they leave the company.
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
                  <FormLabel>LinkedIn profile URL</FormLabel>
                  <FormControl>
                    <Input
                      type="url"
                      inputMode="url"
                      autoComplete="off"
                      placeholder="https://www.linkedin.com/in/jordan-example"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="competitorSlug"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Competitor</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Choose a competitor" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {competitors.map((c) => (
                        <SelectItem key={c.slug} value={c.slug}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Name (optional)</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete="off"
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
                name="title"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Title (optional)</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete="off"
                        {...field}
                        value={field.value ?? ""}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              Use a profile URL (linkedin.com/in/...). A blank name defaults to
              the profile handle; the title sets the tracked role.
            </p>
            <DialogFooter>
              <Button type="submit" disabled={addRep.isPending}>
                {addRep.isPending ? <Spinner /> : <UserPlus />}
                Add rep
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
