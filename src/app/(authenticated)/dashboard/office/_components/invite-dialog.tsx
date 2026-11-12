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
  inviteToSpaceInput,
  type InviteToSpaceInput,
} from "~/server/api/routers/office/spaces/invite.schema";

// Invite by email: the link is shown once, to paste into Slack. Only an
// account with that email can accept it, for 7 days.
export function InviteDialog({
  open,
  onOpenChange,
  spaceId,
  spaceName,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceId: string;
  spaceName: string;
}) {
  const utils = trpc.useUtils();
  const invite = trpc.office.spaces.invite.useMutation();
  const [result, setResult] = useState<{ email: string; url: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const form = useForm<InviteToSpaceInput>({
    resolver: zodResolver(inviteToSpaceInput),
    defaultValues: { spaceId, email: "" },
  });

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setResult(null);
      setCopied(false);
      form.reset({ spaceId, email: "" });
    }
    onOpenChange(next);
  };

  const onSubmit = async (values: InviteToSpaceInput) => {
    try {
      const created = await invite.mutateAsync(values);
      setResult({ email: created.email, url: created.url });
      await utils.office.spaces.get.invalidate({ spaceId });
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const message = result
    ? `Join the ${spaceName} space in HydraSpace (sign in as ${result.email}): ${result.url}`
    : "";
  const copy = async () => {
    await navigator.clipboard.writeText(message);
    setCopied(true);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {result ? "Paste this to them" : `Invite to ${spaceName}`}
          </DialogTitle>
          <DialogDescription>
            {result
              ? "The link works once, for that email, for 7 days. It's shown only here."
              : "They sign in with that email (Google, or a verified account), open the link, and they're in."}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="flex min-w-0 flex-col gap-3">
            <pre className="bg-muted overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
              {message}
            </pre>
            <DialogFooter>
              <Button onClick={() => void copy()} className="h-10 md:h-9">
                {copied ? (
                  <Check className="size-4" />
                ) : (
                  <Copy className="size-4" />
                )}
                {copied ? "Copied" : "Copy"}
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
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Their email</FormLabel>
                    <FormControl>
                      <Input
                        type="email"
                        placeholder="aditya@hydradb.com"
                        autoFocus
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="submit"
                  disabled={invite.isPending}
                  className="h-10 md:h-9"
                >
                  {invite.isPending && <Spinner className="size-4" />}
                  Make the link
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
