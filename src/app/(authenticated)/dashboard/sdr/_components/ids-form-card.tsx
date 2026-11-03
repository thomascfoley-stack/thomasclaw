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

const FIELDS: ReadonlyArray<{ name: keyof IdsFormValues; label: string }> = [
  { name: "emailCampaignId", label: "Email campaign (Thomas Email Daily)" },
  { name: "emailTemplateId", label: "Email template" },
  { name: "linkedinCampaignId", label: "LinkedIn campaign (Agent Native LinkedIn - Thomas)" },
  { name: "linearProjectId", label: "Linear project (Agent natives outreach)" },
  { name: "linearAssigneeEmail", label: "Linear cards assigned to" },
  { name: "monacoUserId", label: "Monaco user the key must act as" },
  { name: "monacoMcpUrl", label: "Monaco MCP URL" },
];

// The ids every lane acts on. A run can touch only these campaigns and this
// project; nothing it reads can change them.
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

  const onSubmit = async (values: IdsFormValues) => {
    try {
      await update.mutateAsync(values);
      showSuccessToast("Saved.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-base">Campaigns and project</CardTitle>
        <CardDescription>
          The only Monaco campaigns and Linear project the lanes act on.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3">
            {FIELDS.map((f) => (
              <FormField
                key={f.name}
                control={form.control}
                name={f.name}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{f.label}</FormLabel>
                    <FormControl>
                      <Input {...field} className="font-mono text-xs" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
            <Button type="submit" className="min-h-11 sm:min-h-9" disabled={update.isPending || !form.formState.isDirty}>
              {update.isPending ? <Spinner /> : null}
              Save
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
