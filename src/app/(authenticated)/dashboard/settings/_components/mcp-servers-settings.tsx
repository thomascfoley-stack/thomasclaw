"use client";

import { McpServersSettingsSkeleton } from "./mcp-servers-settings.skeleton";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Plug, Plus, Trash2 } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { Badge } from "~/components/ui/badge";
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
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { ErrorDisplay } from "~/components/core/error-display";
import { AlertDialog } from "~/components/core/confirm-dialog";
import {
  addMcpServerInput,
  type AddMcpServerInput,
} from "~/server/api/routers/trustclaw/addMcpServer.schema";
import { Spinner } from "~/components/ui/spinner";

export function McpServersSettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getMcpServers.useQuery();
  const servers = data?.servers ?? [];

  const form = useForm<AddMcpServerInput>({
    resolver: zodResolver(addMcpServerInput),
    defaultValues: { label: "", url: "", authToken: "", headerLines: "" },
  });

  const add = trpc.trustclaw.addMcpServer.useMutation({
    onSuccess: (res) => {
      showSuccessToast(`Connected "${res.label}" - ${res.toolCount} tools`);
      form.reset();
      void utils.trustclaw.getMcpServers.invalidate();
    },
    onError: trpcToastOnError,
  });

  const remove = trpc.trustclaw.removeMcpServer.useMutation({
    onSuccess: () => void utils.trustclaw.getMcpServers.invalidate(),
    onError: trpcToastOnError,
  });

  const onSubmit = async (values: AddMcpServerInput) => {
    try {
      await add.mutateAsync(values);
    } catch {
      // trpcToastOnError already surfaced the failure.
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plug className="h-4 w-4" />
          MCP servers
        </CardTitle>
        <CardDescription>
          Paste a Composio (or any) MCP server URL and your agent gains its
          tools. Servers that want a bearer token or API-key header take it
          below. We connect to validate before saving, and the URL and
          credentials are encrypted at rest.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <McpServersSettingsSkeleton />
        ) : error ? (
          <ErrorDisplay
            message="Failed to load MCP servers"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        ) : servers.length > 0 ? (
          <ul className="space-y-2">
            {servers.map((s) => (
              <li
                key={s.id}
                className="border-border bg-muted/30 flex items-center justify-between gap-3 rounded-md border px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-sm font-medium">{s.label}</p>
                    {s.hasAuth ? (
                      <Badge variant="secondary" className="shrink-0 gap-1">
                        <KeyRound className="h-3 w-3" />
                        auth
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground truncate font-mono text-xs">
                    {s.maskedUrl}
                  </p>
                </div>
                <AlertDialog
                  title={`Remove "${s.label}"?`}
                  description="Your agent immediately loses this server's tools. You can add it back later with the same URL."
                  confirmLabel="Remove server"
                  onConfirm={async () => {
                    await remove.mutateAsync({ id: s.id });
                  }}
                  isPending={remove.isPending}
                  trigger={
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      disabled={remove.isPending}
                      aria-label={`Remove ${s.label}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={Plug}
            title="No MCP servers yet"
            description="Paste a server URL below and your agent gains its tools."
          />
        )}

        <Form {...form}>
          <form
            onSubmit={(e) => void form.handleSubmit(onSubmit)(e)}
            className="space-y-3"
          >
            <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
              <FormField
                control={form.control}
                name="label"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Label</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="GitHub MCP"
                        disabled={add.isPending}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="url"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>MCP server URL</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="off"
                        placeholder="https://mcp.composio.dev/…"
                        disabled={add.isPending}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="authToken"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Bearer token (optional)</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="off"
                        placeholder="Sent as Authorization: Bearer …"
                        disabled={add.isPending}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="headerLines"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Extra headers (optional)</FormLabel>
                    <FormControl>
                      <Textarea
                        rows={2}
                        autoComplete="off"
                        placeholder={"X-API-Key: …\none per line"}
                        className="font-mono text-xs"
                        disabled={add.isPending}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            <Button type="submit" variant="outline" disabled={add.isPending}>
              {add.isPending ? (
                <>
                  <Spinner className="mr-2" />
                  Connecting…
                </>
              ) : (
                <>
                  <Plus className="mr-2 h-4 w-4" />
                  Add server
                </>
              )}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
