import { sdrProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { encryptSecret } from "~/server/clients/crypto";
import { getSdrSettings } from "~/server/sdr/settings";
import { setKeysInput } from "./setKeys.schema";

// The SDR's own Monaco and Linear keys, encrypted at rest (enc:v1) and never
// returned: the overview only says whether each is set and when.
export const setKeys = sdrProcedure
  .input(setKeysInput)
  .mutation(async ({ ctx, input }) => {
    await getSdrSettings();
    const now = new Date();
    const data: {
      monacoApiKey?: string | null;
      monacoKeySetAt?: Date | null;
      linearApiKey?: string | null;
      linearKeySetAt?: Date | null;
      updatedByEmail: string;
    } = { updatedByEmail: ctx.session.user.email };
    if (input.monacoApiKey !== undefined) {
      data.monacoApiKey = input.monacoApiKey ? encryptSecret(input.monacoApiKey) : null;
      data.monacoKeySetAt = input.monacoApiKey ? now : null;
    }
    if (input.linearApiKey !== undefined) {
      data.linearApiKey = input.linearApiKey ? encryptSecret(input.linearApiKey) : null;
      data.linearKeySetAt = input.linearApiKey ? now : null;
    }
    await db.sdrSettings.update({ where: { id: "singleton" }, data });
    return { ok: true };
  });
