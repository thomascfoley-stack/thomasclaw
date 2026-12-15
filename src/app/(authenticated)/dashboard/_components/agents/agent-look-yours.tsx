"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  DEFAULT_AGENT_LOOK,
  formatAgentLook,
  parseAgentLook,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import { AvatarEditorDialog } from "./avatar-editor-dialog";
import { avatarSrc } from "./avatar-upload";
import { LiveAvatar } from "./live-avatar";

const TILE =
  "flex size-13 items-center justify-center rounded-xl border transition-colors";

interface AgentLookYoursProps {
  // The stored look string (see parseAgentLook).
  look: string;
  onLook: (look: string) => void;
}

// The avatars the user has uploaded: pick one for this agent, add another,
// or adjust or delete the one picked.
export function AgentLookYours({ look, onLook }: AgentLookYoursProps) {
  const utils = trpc.useUtils();
  const avatars = trpc.trustclaw.getAvatars.useQuery();
  // The avatar open in the editor: its id, or "new" for an upload.
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const parsed = parseAgentLook(look);
  const worn =
    parsed.kind === "custom"
      ? avatars.data?.find((avatar) => avatar.id === parsed.id)
      : undefined;

  const remove = trpc.trustclaw.deleteAvatar.useMutation({
    onSuccess: async () => {
      onLook(DEFAULT_AGENT_LOOK);
      setConfirming(false);
      // Other agents that wore it have been given the default look.
      await utils.trustclaw.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });

  return (
    <div className="space-y-2">
      <div className="border-border grid max-h-60 grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1 overflow-y-auto rounded-xl border p-1.5">
        <button
          type="button"
          aria-label="Upload a picture"
          title="Upload a picture"
          onClick={() => setEditing("new")}
          className={cn(TILE, "hover:bg-accent border-dashed")}
        >
          <Plus className="text-muted-foreground size-5" />
        </button>
        {avatars.data?.map((avatar, index) => {
          const value = formatAgentLook({ kind: "custom", id: avatar.id });
          return (
            <button
              key={avatar.id}
              type="button"
              aria-label={avatar.name}
              title={avatar.name}
              aria-pressed={look === value}
              onClick={() => {
                onLook(value);
                setConfirming(false);
              }}
              className={cn(
                TILE,
                look === value
                  ? "border-primary bg-primary/10"
                  : "hover:bg-accent border-transparent",
              )}
            >
              <LiveAvatar
                src={avatarSrc(avatar.id)}
                rig={avatar.rig}
                size={36}
                offset={index * 1.3}
              />
            </button>
          );
        })}
      </div>

      {worn ? (
        <div className="flex min-h-8 items-center gap-1 text-sm">
          <span className="min-w-0 flex-1 truncate">{worn.name}</span>
          {confirming ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate({ id: worn.id })}
              >
                Delete for good
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirming(false)}
              >
                Keep
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setEditing(worn.id)}
              >
                Adjust
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirming(true)}
              >
                Delete
              </Button>
            </>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          {avatars.data?.length
            ? "Pick one, or upload another."
            : "Upload a picture of anyone or anything with a face: yourself, your dog, a statue. It blinks, looks around and smiles."}
        </p>
      )}

      {editing && (
        <AvatarEditorDialog
          key={editing}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          avatar={
            editing === "new"
              ? undefined
              : avatars.data?.find((avatar) => avatar.id === editing)
          }
          onSaved={(id) => onLook(formatAgentLook({ kind: "custom", id }))}
        />
      )}
    </div>
  );
}
