"use client";

import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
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
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import {
  AGENT_COLOR_KEYS,
  AGENT_SHAPES,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import { agentFields } from "~/server/api/routers/trustclaw/createAgent.schema";
import { AgentAvatar } from "./agent-avatar";

const agentForm = z.object(agentFields);
type AgentForm = z.infer<typeof agentForm>;

const BLANK: AgentForm = {
  name: "",
  role: "",
  color: "pink",
  shape: "blob",
  instructions: "",
  heartbeat: true,
};

function browserTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

interface AgentFormDialogProps {
  // Set to edit an existing agent (or turn a chat into one).
  agent?: { id: string } & AgentForm;
  trigger: ReactNode;
  onSaved?: () => void;
}

export function AgentFormDialog({
  agent,
  trigger,
  onSaved,
}: AgentFormDialogProps) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const form = useForm<AgentForm>({
    resolver: zodResolver(agentForm),
    defaultValues: agent ?? BLANK,
  });
  const refresh = () => {
    void utils.trustclaw.getConversations.invalidate();
    void utils.trustclaw.getAgentWork.invalidate();
    void utils.trustclaw.getInstance.invalidate();
  };
  const create = trpc.trustclaw.createAgent.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const update = trpc.trustclaw.updateAgent.useMutation({
    onError: trpcToastOnError,
    onSuccess: refresh,
  });
  const pending = create.isPending || update.isPending;

  const submit = form.handleSubmit(async (values) => {
    const timezone = browserTimezone();
    if (agent) {
      await update.mutateAsync({ id: agent.id, ...values, timezone });
      showSuccessToast("Agent updated");
    } else {
      await create.mutateAsync({ ...values, timezone });
      showSuccessToast(`${values.name} is on the roster`);
      form.reset(BLANK);
    }
    setOpen(false);
    onSaved?.();
  });

  const color = form.watch("color");
  const shape = form.watch("shape");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) form.reset(agent ?? BLANK);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{agent ? "Agent setup" : "New agent"}</DialogTitle>
          <DialogDescription>
            A standing agent with its own thread, memory and jobs. It keeps
            working between your messages.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            <div className="flex items-start gap-3">
              <AgentAvatar color={color} shape={shape} size={52} />
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Name</FormLabel>
                      <FormControl>
                        <Input placeholder="Lena" autoFocus {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="role"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Role</FormLabel>
                      <FormControl>
                        <Input placeholder="EA" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>

            <FormField
              control={form.control}
              name="color"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Look</FormLabel>
                  <div className="flex flex-wrap gap-2">
                    {AGENT_COLOR_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-label={`Colour: ${key}`}
                        aria-pressed={field.value === key}
                        onClick={() => field.onChange(key)}
                        className={cn(
                          "flex size-11 items-center justify-center rounded-xl border transition-colors md:size-10",
                          field.value === key
                            ? "border-primary bg-primary/10"
                            : "hover:bg-accent border-transparent",
                        )}
                      >
                        <AgentAvatar color={key} shape={shape} size={26} />
                      </button>
                    ))}
                  </div>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="shape"
              render={({ field }) => (
                <FormItem>
                  <div className="flex flex-wrap gap-2">
                    {AGENT_SHAPES.map((key) => (
                      <button
                        key={key}
                        type="button"
                        aria-label={`Shape: ${key}`}
                        aria-pressed={field.value === key}
                        onClick={() => field.onChange(key)}
                        className={cn(
                          "flex size-11 items-center justify-center rounded-xl border transition-colors md:size-10",
                          field.value === key
                            ? "border-primary bg-primary/10"
                            : "hover:bg-accent border-transparent",
                        )}
                      >
                        <AgentAvatar color={color} shape={key} size={26} />
                      </button>
                    ))}
                  </div>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="instructions"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Standing instructions</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={5}
                      placeholder="You run my inbox and calendar. Watch for anything from customers, draft replies in my voice, and flag what needs a decision from me."
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    What this agent is for and how it works. It reads this on
                    every run and on every heartbeat.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="heartbeat"
              render={({ field }) => (
                <FormItem className="border-border flex items-center justify-between gap-3 rounded-lg border p-3">
                  <div className="space-y-0.5">
                    <FormLabel>Heartbeat</FormLabel>
                    <FormDescription>
                      Wakes hourly, weekdays 8 to 5, checks its own work and
                      flags only what needs you. It never sends or changes
                      anything by itself.
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending && <Spinner />}
                {agent ? "Save" : "Create agent"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
