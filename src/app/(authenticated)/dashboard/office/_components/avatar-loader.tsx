"use client";

import { useEffect, useRef } from "react";
import { trpc } from "~/clients/trpc";
import { avatarSrc } from "~/app/(authenticated)/dashboard/_components/agents/avatar-upload";
import { Face } from "~/app/(authenticated)/dashboard/_components/agents/face";
import { FACE_CAST } from "~/app/(authenticated)/dashboard/_components/agents/face-cast";
import { loadAvatarPixels } from "~/app/(authenticated)/dashboard/_components/agents/live-avatar-pixels";
import {
  PORTRAIT_RIGS,
  portraitSrc,
} from "~/app/(authenticated)/dashboard/_components/agents/portraits";
import type { AvatarRig } from "~/lib/live-avatar/rig";
import {
  parseAgentLook,
  type AgentFace,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import {
  CUT_SIDE,
  headFromFace,
  headFromPicture,
  headKey,
  headOf,
  keepHead,
} from "./avatar-heads";
import type { OfficeBot } from "./office-model";

type Look = NonNullable<OfficeBot["look"]>;

function PictureHead({
  look,
  src,
  rig,
}: {
  look: Look;
  src: string;
  rig: AvatarRig;
}) {
  const { color, look: name } = look;
  useEffect(() => {
    let cancelled = false;
    void loadAvatarPixels(src, CUT_SIDE).then((pixels) => {
      if (cancelled || !pixels) return;
      keepHead({ color, look: name }, headFromPicture(pixels, rig, color));
    });
    return () => {
      cancelled = true;
    };
  }, [src, rig, color, name]);
  return null;
}

function UploadedHead({ look, id }: { look: Look; id: string }) {
  const avatars = trpc.trustclaw.getAvatars.useQuery(undefined, {
    staleTime: 5 * 60_000,
  });
  const avatar = avatars.data?.find((item) => item.id === id);
  if (!avatar) return null;
  return <PictureHead look={look} src={avatarSrc(id)} rig={avatar.rig} />;
}

function FaceHead({ look, face }: { look: Look; face: AgentFace }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { color, look: name } = look;
  useEffect(() => {
    const drawing = ref.current?.querySelector("svg");
    if (!drawing || headOf({ color, look: name })) return;
    headFromFace(drawing, FACE_CAST[face].skin, color).then(
      (head) => keepHead({ color, look: name }, head),
      // Without its drawing it stays one of the office's people.
      () => undefined,
    );
  }, [color, name, face]);
  return (
    <span ref={ref} hidden>
      <Face face={face} size={100} />
    </span>
  );
}

// Gets the heads of the agents that look like a picture or one of the cast
// ready for the map (avatar-heads.ts). Shows nothing.
export function AvatarLoader({ bots }: { bots: OfficeBot[] }) {
  const looks = new Map(
    bots.flatMap(({ look }) => (look ? [[headKey(look), look] as const] : [])),
  );
  return [...looks].map(([key, look]) => {
    const parsed = parseAgentLook(look.look);
    if (parsed.kind === "portrait") {
      return (
        <PictureHead
          key={key}
          look={look}
          src={portraitSrc(parsed.key)}
          rig={PORTRAIT_RIGS[parsed.key]}
        />
      );
    }
    if (parsed.kind === "custom") {
      return <UploadedHead key={key} look={look} id={parsed.id} />;
    }
    if (parsed.kind === "face") {
      return <FaceHead key={key} look={look} face={parsed.key} />;
    }
    return null;
  });
}
