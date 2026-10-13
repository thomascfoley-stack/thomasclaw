"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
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
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { setCompanyIcpFitInput } from "~/server/api/routers/radar/setCompanyIcpFit.schema";
import { ICP_FIT_THRESHOLD } from "~/server/radar/config";

const icpFitFormSchema = setCompanyIcpFitInput.pick({ icpFit: true });

export function IcpFitForm({
  companyId,
  companyName,
  icpFit,
  onDone,
}: {
  companyId: string;
  companyName: string;
  icpFit: number | null;
  onDone: () => void;
}) {
  const utils = trpc.useUtils();
  const setFit = trpc.radar.setCompanyIcpFit.useMutation({
    onSuccess: () => void utils.radar.invalidate(),
  });
  const form = useForm({
    resolver: zodResolver(icpFitFormSchema),
    defaultValues: { icpFit },
  });

  const save = async (value: number | null) => {
    try {
      await setFit.mutateAsync({ companyId, icpFit: value });
      showSuccessToast(
        value === null
          ? `Cleared the ICP fit for ${companyName}`
          : `Set ${companyName} to ICP fit ${value}`,
      );
      onDone();
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Form {...form}>
      <form
        onSubmit={(e) =>
          void form.handleSubmit((values) => save(values.icpFit))(e)
        }
        className="space-y-3"
      >
        <FormField
          control={form.control}
          name="icpFit"
          render={({ field }) => (
            <FormItem>
              <FormLabel>ICP fit (0 to 100)</FormLabel>
              <FormControl>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  placeholder="No score"
                  name={field.name}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  value={field.value ?? ""}
                  onChange={(e) =>
                    field.onChange(
                      e.target.value === "" ? null : e.target.valueAsNumber,
                    )
                  }
                />
              </FormControl>
              <FormDescription>
                {`${ICP_FIT_THRESHOLD}+ counts as ICP fit.`}
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="flex justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={setFit.isPending || icpFit === null}
            onClick={() => void save(null)}
          >
            Clear
          </Button>
          <Button type="submit" size="sm" disabled={setFit.isPending}>
            {setFit.isPending && <Spinner />}
            Save
          </Button>
        </div>
      </form>
    </Form>
  );
}
