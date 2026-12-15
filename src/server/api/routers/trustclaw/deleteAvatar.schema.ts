import { z } from "zod";

export const deleteAvatarInput = z.object({ id: z.string().uuid() });
