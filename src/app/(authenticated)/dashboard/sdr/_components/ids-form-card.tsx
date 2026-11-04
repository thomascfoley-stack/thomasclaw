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
import { updateSettingsInput } from "~/server/api/routers/sdr/updateSettings.schema";

type Settings = RouterOutputs["sdr"]["getOverview"]["settings"];

const idsFormSchema = updateSettingsInput
  .pick({
    emailCampaignId: true,
    emailTemplateId: true,
    linkedinCampaignId: true,
    linearProjectId: true,
    linearAssigneeEmail: true,
    monacoUserId: true,
    monacoMcpUrl: true,
  })
  .required();
type IdsFormValues = z.infer<typeof idsFormSchema>;

// The ids every lane acts on. A run can touch only these campaigns and this
// project; nothing it reads can change them. Campaigns are easier to pick
// from the Campaigns tab, which fills these in by name.
export function IdsFormCard({ settings }: { settings: Settings }) {
  const utils = trpc.useUtils();
  const update = trpc.sdr.updateSettings.useMutation({
    onSuccess: () => void utils.sdr.getOverview.invalidate(),
  });
  const form = useForm<IdsFormValues>({
    resolver: zodResolver(idsFormSchema),
    defaultValues: {
      emailCampaignId: settings.emailCampaignId,
      emailTemplateId: settings.emailTemplateId,
      linkedinCampaignId: settings.linkedinCampaignId,
      linearProjectId: settings.linearProjectId,
      linearAssigneeEmail: settings.linearAssigneeEmail,
      monacoUserId: settings.monacoUserId,
      monacoMcpUrl: settings.monacoMcpUrl,
    },
  });

  const fields: ReadonlyArray<{
    name: keyof IdsFormValues;
    label: string;
    help?: string;
  }> = [
    {
      name: "emailCampaignId",
      label: "SDR 1 email campaign",
      help: settings.emailCampaignName
        ? `${settings.emailCampaignName}, picked under Campaigns.`
        : "Pick it by name under Campaigns.",
    },
    {
      name: "emailTemplateId",
      label: "SDR 1 email template",
      help: "Today's email count is keyed on it.",
    },
    {
      name: "linkedinCampaignId",
      label: "SDR 3 LinkedIn campaign",
      help: settings.linkedinCampaignName
        ? `${settings.linkedinCampaignName}, picked under Campaigns.`
        : "Pick it by name under Campaigns.",
    },
    {
      name: "linearProjectId",
      label: "Linear project",
      help: "Agent natives outreach.",
    },
    { name: "linearAssigneeEmail", label: "Linear cards assigned to" },
    { name: "monacoUserId", label: "Monaco user the key must act as" },
    { name: "monacoMcpUrl", label: "Monaco MCP URL" },
  ];

  const onSubmit = async (values: IdsFormValues) => {
    const dirty = form.formState.dirtyFields;
    const changed = Object.fromEntries(
      Object.entries(values).filter(([k]) => dirty[k as keyof IdsFormValues]),
    );
    try {
      await update.mutateAsync(changed);
      form.reset(values);
      showSuccessToast("Saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Ids the lanes act on</CardTitle>
        <CardDescription>
          The only Monaco campaigns and Linear project a run can touch.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
            {fields.map((f) => (
              <FormField
                key={f.name}
                control={form.control}
                name={f.name}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{f.label}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        className="min-h-11 font-mono text-xs sm:min-h-9"
                      />
                    </FormControl>
                    {f.help ? (
                      <FormDescription>{f.help}</FormDescription>
                    ) : null}
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <Button
              type="submit"
              className="min-h-11 sm:min-h-9"
              disabled={update.isPending || !form.formState.isDirty}
            >
              {update.isPending ? <Spinner /> : null}
              Save ids
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
