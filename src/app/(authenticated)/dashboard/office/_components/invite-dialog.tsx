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
import dayjs from "~/lib/dayjs";
import {
  inviteToSpaceInput,
  MAX_PEOPLE_PER_LINK,
  type InviteToSpaceInput,
} from "~/server/api/routers/office/spaces/invite.schema";

// The owner makes a link and passes it on. It is shown only here: the server
// keeps its hash.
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
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const form = useForm<InviteToSpaceInput>({
    resolver: zodResolver(inviteToSpaceInput),
    defaultValues: { spaceId, maxUses: 1 },
  });
  const people = form.watch("maxUses");

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setLink(null);
      setCopied(false);
      form.reset({ spaceId, maxUses: 1 });
    }
    onOpenChange(next);
  };

  // A browser can refuse it; the link is on screen to copy by hand.
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const onSubmit = async (values: InviteToSpaceInput) => {
    try {
      const created = await invite.mutateAsync(values);
      setLink(created);
      await copy(created.url);
      await Promise.all([
        utils.office.spaces.get.invalidate({ spaceId }),
        utils.office.spaces.getLog.invalidate({ spaceId }),
      ]);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {link ? "Invite link" : `Invite to ${spaceName}`}
          </DialogTitle>
          <DialogDescription>
            {link
              ? `Send it to ${people === 1 ? "one person" : `up to ${people} people`}. It works until ${dayjs(link.expiresAt).format("MMM D, h:mm A")} and is shown only here.`
              : "Whoever opens the link can join, and can create an account on the way. It works for 7 days."}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="flex min-w-0 flex-col gap-3">
            <pre className="bg-muted overflow-auto rounded-md p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
              {link.url}
            </pre>
            <DialogFooter>
              <Button
                onClick={() => void copy(link.url)}
                className="h-10 md:h-9"
              >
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
                name="maxUses"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>How many people can use it</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={MAX_PEOPLE_PER_LINK}
                        autoFocus
                        {...field}
                        value={Number.isNaN(field.value) ? "" : field.value}
                        onChange={(e) => field.onChange(e.target.valueAsNumber)}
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
                  {invite.isPending ? (
                    <Spinner className="size-4" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                  Copy invite link
                </Button>
              </DialogFooter>
            </form>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}
