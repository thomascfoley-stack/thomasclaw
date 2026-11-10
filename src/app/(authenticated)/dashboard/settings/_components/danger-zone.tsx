"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "~/components/ui/dialog";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { Spinner } from "~/components/ui/spinner";

const CONFIRM_TEXT = "delete my agent";

export function DangerZone() {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const router = useRouter();
  const utils = trpc.useUtils();

  const deleteInstance = trpc.trustclaw.deleteInstance.useMutation({
    onSuccess: async () => {
      showSuccessToast("Agent deleted");
      // Drop all cached instance state so onboarding doesn't render stale data.
      await utils.invalidate();
      router.push("/dashboard");
    },
    onError: trpcToastOnError,
  });

  const isConfirmed = confirmText === CONFIRM_TEXT;

  return (
    <Card className="border-destructive/50">
      <CardHeader>
        <CardTitle className="text-destructive">Danger zone</CardTitle>
        <CardDescription>This can&apos;t be undone.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">Delete my agent</p>
            <p className="text-muted-foreground text-sm">
              Permanently deletes your agent and everything in it: conversations
              and messages, memories, buckets and knowledge sources, scheduled
              tasks, personalities, skills, custom models, MCP servers, saved
              API keys, your Telegram link and generated images. Your login is
              kept, so you can sign in and set up a fresh agent afterwards.
            </p>
          </div>
          <Dialog
            open={open}
            onOpenChange={(v) => {
              setOpen(v);
              if (!v) setConfirmText("");
            }}
          >
            <Button
              variant="destructive"
              className="h-11 shrink-0 sm:h-9"
              onClick={() => setOpen(true)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete agent
            </Button>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete your agent?</DialogTitle>
                <DialogDescription>
                  This can&apos;t be undone. Conversations, memories, knowledge
                  sources, scheduled tasks, personalities, skills, custom
                  models, MCP servers, saved API keys and settings are
                  permanently deleted. Your login is kept.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-4">
                <Label htmlFor="delete-confirm-text">
                  Type <strong>{CONFIRM_TEXT}</strong> to confirm
                </Label>
                <Input
                  id="delete-confirm-text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  placeholder={CONFIRM_TEXT}
                />
              </div>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost" disabled={deleteInstance.isPending}>
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  variant="destructive"
                  disabled={!isConfirmed || deleteInstance.isPending}
                  onClick={() => void deleteInstance.mutateAsync()}
                >
                  {deleteInstance.isPending ? (
                    <>
                      <Spinner className="mr-2" />
                      Deleting...
                    </>
                  ) : (
                    "Delete agent"
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardContent>
    </Card>
  );
}
