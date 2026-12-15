import { z } from "zod";
import { avatarRigSchema } from "~/lib/live-avatar/rig";

export const saveAvatarInput = z.object({
  // Set to change an avatar's name or rig; left out to add a new one.
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(40),
  // The picture as a data URL (PNG, JPEG or WebP). Needed for a new avatar
  // and ignored for an existing one, whose picture never changes.
  image: z.string().max(1_000_000).optional(),
  rig: avatarRigSchema,
  // Set when the page fitted the shapes by itself: what the user has saved
  // since then stays.
  unlessFitted: z.boolean().optional(),
});
