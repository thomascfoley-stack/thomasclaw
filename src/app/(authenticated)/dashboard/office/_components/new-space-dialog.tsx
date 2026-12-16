"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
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
  createSpaceInput,
  type CreateSpaceInput,
} from "~/server/api/routers/office/spaces/create.schema";

// A new space: one name, then the page opens it so the owner can invite
// people and seat bots.
export function NewSpaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const create = trpc.office.spaces.create.useMutation();
  const form = useForm<CreateSpaceInput>({
    resolver: zodResolver(createSpaceInput),
    defaultValues: { name: "" },
  });

  const onSubmit = async (values: CreateSpaceInput) => {
    try {
      const space = await create.mutateAsync(values);
      await utils.office.spaces.list.invalidate();
      form.reset({ name: "" });
      onOpenChange(false);
      router.push(`/dashboard/office?space=${space.id}`);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New space</DialogTitle>
          <DialogDescription>
            A shared brain for a few people: seat bots from your office in
            it, share memory, and get its smoke break&apos;s ideas. Human chat
            never goes in; invite-only.
          </DialogDescription>
        </DialogHeader>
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
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input placeholder="Book club" autoFocus {...field} />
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
                Create space
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
