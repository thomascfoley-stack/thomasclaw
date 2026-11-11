"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Users } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import {
  createGroupConversationInput,
  type CreateGroupConversationInput,
} from "~/server/api/routers/trustclaw/createGroupConversation.schema";

interface NewGroupDialogProps {
  // The chats that can be members.
  agents: { id: string; title: string }[];
  onCreated?: () => void;
}

export function NewGroupDialog({ agents, onCreated }: NewGroupDialogProps) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? agents.filter((agent) => agent.title.toLowerCase().includes(needle))
    : agents;
  const form = useForm<CreateGroupConversationInput>({
    resolver: zodResolver(createGroupConversationInput),
    defaultValues: { title: "", memberIds: [] },
  });
  const create = trpc.trustclaw.createGroupConversation.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      void utils.trustclaw.getConversations.invalidate();
      void utils.trustclaw.getInstance.invalidate();
    },
  });

  const submit = form.handleSubmit(async (values) => {
    await create.mutateAsync(values);
    showSuccessToast("Room opened");
    setOpen(false);
    setFilter("");
    form.reset();
    onCreated?.();
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-8 shrink-0"
          aria-label="New room"
          title="New room"
          disabled={agents.length < 2}
        >
          <Users className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New room</DialogTitle>
          <DialogDescription>
            A room puts two or more of your agents in one chat. Each answers
            from its own memory, under its own name.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Name</FormLabel>
                  <FormControl>
                    <Input placeholder="Deal review" autoFocus {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="memberIds"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Agents
                    {field.value.length > 0 && (
                      <span className="text-muted-foreground font-normal">
                        {field.value.length} picked
                      </span>
                    )}
                  </FormLabel>
                  {agents.length > 8 && (
                    <Input
                      type="search"
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                      placeholder="Search your agents"
                      aria-label="Search your agents"
                      className="h-9"
                    />
                  )}
                  <div className="border-border max-h-60 space-y-0.5 overflow-y-auto rounded-lg border p-1">
                    {shown.length === 0 && (
                      <p className="text-muted-foreground px-2 py-3 text-sm">
                        No agents match.
                      </p>
                    )}
                    {shown.map((agent) => {
                      const checked = field.value.includes(agent.id);
                      return (
                        <label
                          key={agent.id}
                          className="hover:bg-accent flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-sm md:min-h-9"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) =>
                              field.onChange(
                                next === true
                                  ? [...field.value, agent.id]
                                  : field.value.filter((id) => id !== agent.id),
                              )
                            }
                          />
                          <span className="min-w-0 truncate">
                            {agent.title}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={create.isPending}>
                {create.isPending && <Spinner />}
                Open room
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
