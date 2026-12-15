"use client";

import { useEffect, useRef } from "react";
import { trpc } from "~/clients/trpc";
import { hasShapes } from "./avatar-rig-parts";
import { AVATAR_SIDE, avatarSrc } from "./avatar-upload";
import { loadAvatarPixels } from "./live-avatar-pixels";

// Avatars saved before shapes could follow their edges get theirs by
// themselves, one after another, as soon as the page shows any avatar. It
// only listens for the list: the page asks for it when it needs it.
export function FitSavedAvatars() {
  const utils = trpc.useUtils();
  const avatars = trpc.trustclaw.getAvatars.useQuery(undefined, {
    enabled: false,
  });
  const { mutateAsync } = trpc.trustclaw.saveAvatar.useMutation();
  const tried = useRef(new Set<string>());
  const working = useRef(false);

  useEffect(() => {
    const next = () =>
      utils.trustclaw.getAvatars
        .getData()
        ?.find(
          ({ id, rig }) =>
            !tried.current.has(id) && !rig.fitted && !hasShapes(rig),
        );

    async function fitThem() {
      const { fitAll } = await import("./avatar-fit");
      for (let avatar = next(); avatar; avatar = next()) {
        const { id, name, rig } = avatar;
        tried.current.add(id);
        const pixels = await loadAvatarPixels(avatarSrc(id), AVATAR_SIDE);
        if (!pixels) continue;
        const fit = await fitAll(rig, { pixels, side: AVATAR_SIDE });
        await mutateAsync({
          id,
          name,
          rig: { ...fit.rig, fitted: true },
          unlessFitted: true,
        });
        await utils.trustclaw.getAvatars.invalidate();
      }
    }

    if (working.current || !next()) return;
    working.current = true;
    // Nobody asked for this, so when it fails it is left for the next visit.
    void fitThem()
      .catch(() => undefined)
      .finally(() => {
        working.current = false;
      });
  }, [avatars.data, mutateAsync, utils]);

  return null;
}
