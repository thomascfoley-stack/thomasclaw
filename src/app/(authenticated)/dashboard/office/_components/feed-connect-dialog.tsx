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
  connectFeedInput,
  type ConnectFeedInput,
} from "~/server/api/routers/office/connectFeed.schema";

function botInstructions(endpoint: string, token: string): string {
  return [
    "Every time you regenerate status.json for Bot Office, also push it to ThomasClaw:",
    "",
    `curl -sS -X POST ${endpoint} \\`,
    `  -H "Authorization: Bearer ${token}" \\`,
    '  -H "Content-Type: application/json" \\',
    "  --data-binary @status.json",
    "",
    "A 200 reply means the office updated. Keep the token secret.",
  ].join("\n");
}

export function FeedConnectDialog({
  open,
  onOpenChange,
  endpoint,
  defaultName,
  rotating,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  endpoint: string;
  defaultName: string;
  rotating: boolean;
}) {
  const utils = trpc.useUtils();
  const connect = trpc.office.connectFeed.useMutation();
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const form = useForm<ConnectFeedInput>({
    resolver: zodResolver(connectFeedInput),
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

  const onSubmit = async (values: ConnectFeedInput) => {
    try {
      const result = await connect.mutateAsync(values);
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
            {token
              ? "Send this to your bot"
              : rotating
                ? "Rotate the feed token"
                : "Connect an agent platform"}
          </DialogTitle>
          <DialogDescription>
            {token
              ? "This token is shown once. Paste these instructions into the bot that writes status.json (for Grok Bot, the bot running Bot Office)."
              : rotating
                ? "The current token stops working at once. The desks keep the last snapshot until the next push."
                : "Your platform pushes its status.json here, and its bots join the floor next to this app's agents."}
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
                    <FormLabel>Platform name</FormLabel>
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
                  disabled={connect.isPending}
                  className="h-10 md:h-9"
                >
                  {connect.isPending && <Spinner className="size-4" />}
                  {rotating ? "Rotate token" : "Create token"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
