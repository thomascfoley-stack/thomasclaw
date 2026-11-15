"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Building2, User } from "lucide-react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormMessage,
} from "~/components/ui/form";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import {
  runLabComparisonInput,
  type RunLabComparisonInput,
} from "~/server/api/routers/lab/run.schema";

type Run = RouterOutputs["lab"]["run"];

// Ask a question and have it answered both ways. The one action this room
// is for.
export function LabAsk({
  canUseCompany,
  onResult,
}: {
  canUseCompany: boolean;
  onResult: (run: Run) => void;
}) {
  const utils = trpc.useUtils();
  const form = useForm<RunLabComparisonInput>({
    resolver: zodResolver(runLabComparisonInput),
    defaultValues: { query: "", scope: "personal" },
  });
  const run = trpc.lab.run.useMutation({
    onSuccess: () => {
      void utils.lab.getSummary.invalidate();
      void utils.lab.getChart.invalidate();
      void utils.lab.list.invalidate();
    },
  });

  const onSubmit = async (values: RunLabComparisonInput) => {
    try {
      onResult(await run.mutateAsync(values));
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const scopes = [
    { value: "personal", label: "My graph", icon: User },
    ...(canUseCompany
      ? [{ value: "company", label: "Company graph", icon: Building2 }]
      : []),
  ] as const;

  return (
    <Form {...form}>
      <form
        onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
        className="space-y-3"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <FormField
            control={form.control}
            name="query"
            render={({ field }) => (
              <FormItem className="flex-1">
                <FormControl>
                  <Input
                    aria-label="Question to compare"
                    placeholder="Ask something your graph should know"
                    autoComplete="off"
                    disabled={run.isPending}
                    className="h-11 sm:h-10"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <Button
            type="submit"
            variant="brand"
            disabled={run.isPending}
            className="h-11 sm:h-10"
          >
            {run.isPending && <Spinner className="mr-2" />}
            {run.isPending ? "Comparing" : "Compare"}
          </Button>
        </div>
        {scopes.length > 1 && (
          <FormField
            control={form.control}
            name="scope"
            render={({ field }) => (
              <div
                role="radiogroup"
                aria-label="Graph to ask"
                className="border-border inline-flex overflow-hidden rounded-lg border"
              >
                {scopes.map(({ value, label, icon: Icon }) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={field.value === value}
                    disabled={run.isPending}
                    onClick={() => field.onChange(value)}
                    className={cn(
                      "flex h-11 items-center gap-2 px-3 text-xs font-medium transition-colors sm:h-8",
                      field.value === value
                        ? "bg-accent text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            )}
          />
        )}
      </form>
    </Form>
  );
}
