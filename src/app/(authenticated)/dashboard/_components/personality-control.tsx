"use client";

import { trpc } from "~/clients/trpc";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { PersonalityAvatar } from "~/app/_components/personality-avatar";
import { NO_PERSONALITY } from "~/server/api/routers/trustclaw/agent/chat-agent";
import { useChatAgent } from "./use-chat-agent";

// Radix Select forbids empty item values - sentinel for "no active persona"
// (clears activePersonalityId, falling back to the model's default voice).
const DEFAULT_VOICE = "__default__";

interface PersonalityControlProps {
  // Borderless, small: for the row under the composer.
  compact?: boolean;
  // Set: this chat's own personality. Unset: the default for new chats.
  conversationId?: string;
}

export function PersonalityControl({
  compact = false,
  conversationId,
}: PersonalityControlProps) {
  const chat = useChatAgent(conversationId);
  const utils = trpc.useUtils();
  const { data } = trpc.trustclaw.getPersonalities.useQuery();

  const updateSettings = trpc.trustclaw.updateSettings.useMutation({
    // Optimistic: reflect the pick immediately - without this the closed
    // select snaps back to the old value until the refetch lands.
    onMutate: async (input) => {
      await utils.trustclaw.getPersonalities.cancel();
      const prev = utils.trustclaw.getPersonalities.getData();
      utils.trustclaw.getPersonalities.setData(undefined, (old) =>
        old
          ? { ...old, activePersonalityId: input.activePersonalityId ?? null }
          : old,
      );
      return { prev };
    },
    onError: (error, _vars, ctx) => {
      if (ctx?.prev) {
        utils.trustclaw.getPersonalities.setData(undefined, ctx.prev);
      }
      trpcToastOnError(error);
    },
    onSettled: () => void utils.trustclaw.getPersonalities.invalidate(),
  });

  if (!data || data.personalities.length === 0) {
    return null;
  }

  // A chat that hasn't chosen follows the default; "none" is its own choice.
  const chosen = conversationId ? chat.personalityId : null;
  const current =
    chosen === null
      ? data.activePersonalityId
      : chosen === NO_PERSONALITY
        ? null
        : chosen;

  return (
    <Select
      value={current ?? DEFAULT_VOICE}
      disabled={updateSettings.isPending}
      onValueChange={(value) => {
        const next = value === DEFAULT_VOICE ? null : value;
        void (conversationId
          ? chat.setPersonality(next)
          : updateSettings.mutateAsync({ activePersonalityId: next }));
      }}
    >
      <SelectTrigger
        size={compact ? "sm" : "default"}
        className={
          compact
            ? "text-muted-foreground hover:text-foreground hover:bg-accent w-auto max-w-[10rem] gap-1 rounded-lg border-0 bg-transparent px-2 text-xs font-medium shadow-none data-[size=sm]:h-7 dark:bg-transparent"
            : "h-9 w-[130px] sm:w-[150px]"
        }
        aria-label="Personality"
      >
        <SelectValue placeholder="Personality" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_VOICE}>
          <span className="text-muted-foreground">Default voice</span>
        </SelectItem>
        {data.personalities.map((personality) => (
          <SelectItem key={personality.id} value={personality.id}>
            <span className="flex items-center gap-2">
              <PersonalityAvatar avatarKey={personality.avatarKey} size={20} />
              {personality.name}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
