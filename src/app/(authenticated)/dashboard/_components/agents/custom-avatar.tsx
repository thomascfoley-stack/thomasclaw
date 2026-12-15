"use client";

import { trpc } from "~/clients/trpc";
import { avatarSrc } from "./avatar-upload";
import { Face } from "./face";
import { LiveAvatar } from "./live-avatar";

interface CustomAvatarProps {
  // The uploaded avatar's id.
  id: string;
  size: number;
  offset?: number;
}

// An avatar the user uploaded, alive. Its rig comes from the list of their
// avatars, which every avatar on the page shares. One that has since been
// deleted shows the face a new agent starts with.
export function CustomAvatar({ id, size, offset }: CustomAvatarProps) {
  const avatars = trpc.trustclaw.getAvatars.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const avatar = avatars.data?.find((item) => item.id === id);
  if (avatar) {
    return (
      <LiveAvatar
        src={avatarSrc(id)}
        rig={avatar.rig}
        size={size}
        offset={offset}
      />
    );
  }
  if (avatars.isPending) {
    return (
      <span
        className="bg-muted block rounded-[28%]"
        style={{ width: size, height: size }}
      />
    );
  }
  return <Face face="pip" size={Math.round(size * 1.25)} />;
}
