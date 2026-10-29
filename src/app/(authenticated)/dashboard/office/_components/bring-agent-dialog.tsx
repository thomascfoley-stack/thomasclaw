"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Copy } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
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
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import {
  createAgentPassInput,
  type CreateAgentPassInput,
} from "~/server/api/routers/office/createAgentPass.schema";

function botInstructions(endpoint: string, token: string): string {
  return [
    "Every time you regenerate status.json for Bot Office, also push it to ThomasClaw:",
    "",
    `curl -sS -X POST ${endpoint} \\`,
    `  -H "Authorization: Bearer ${token}" \\`,
    '  -H "Content-Type: application/json" \\',
    "  --data-binary @status.json",
    "",
    "A 200 reply means the office updated. Keep the pass in an environment variable, never in a prompt; it expires after 90 days without use and can be revoked from the Office page.",
  ].join("\n");
}

// "Bring an agent": names the agent, mints its pass (shown once) and hands
// over the push instructions.
export function BringAgentDialog({
  open,
  onOpenChange,
  endpoint,
  defaultName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: string;
  defaultName: string;
}) {
  const utils = trpc.useUtils();
  const create = trpc.office.createAgentPass.useMutation();
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const form = useForm<CreateAgentPassInput>({
    resolver: zodResolver(createAgentPassInput),
    defaultValues: { name: defaultName },
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setToken(null);
      setCopied(false);
      form.reset({ name: defaultName });
    }
    onOpenChange(next);
  };

  const onSubmit = async (values: CreateAgentPassInput) => {
    try {
      const result = await create.mutateAsync(values);
      setToken(result.token);
      await Promise.all([
        utils.office.getFeed.invalidate(),
        utils.office.getOffice.invalidate(),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const instructions = token ? botInstructions(endpoint, token) : "";
  const copy = async () => {
    await navigator.clipboard.writeText(instructions);
    setCopied(true);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {token ? "Give this to your agent" : "Bring an agent"}
          </DialogTitle>
          <DialogDescription>
            {token
              ? "This pass is shown once. Paste these instructions into the agent that writes status.json (for Grok Bot, the bot running Bot Office)."
              : "The agent gets its own pass to report what it's doing. It can be revoked any time, and it expires after 90 days without use."}
          </DialogDescription>
        </DialogHeader>

        {token ? (
          <div className="flex min-w-0 flex-col gap-3">
            <pre className="bg-muted max-h-64 overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
              {instructions}
            </pre>
            <DialogFooter>
              <Button onClick={() => void copy()} className="h-10 md:h-9">
                {copied ? (
                  <Check className="size-4" />
                ) : (
                  <Copy className="size-4" />
                )}
                {copied ? "Copied" : "Copy instructions"}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-4"
            >
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Agent or platform</FormLabel>
                    <FormControl>
                      <Input placeholder="Grok Bot" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="submit"
                  disabled={create.isPending}
                  className="h-10 md:h-9"
                >
                  {create.isPending && <Spinner className="size-4" />}
                  Create pass
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
