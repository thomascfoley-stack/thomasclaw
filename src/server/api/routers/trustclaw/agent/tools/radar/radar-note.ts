import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { createAction } from "~/server/radar/actions";
import type { RadarToolActor } from "./actor";
import { radarNoteSchema, type RadarNoteInput } from "./radar-note.schema";

export function createRadarNoteTool(
  actor: RadarToolActor,
): Tool<RadarNoteInput, Record<string, unknown>> {
  return {
    description:
      "Add a short note to a Radar account's history (an observation, a decision, something the user told you about the account).",
    inputSchema: zodSchema(radarNoteSchema),
    execute: async ({ companyId, text }) => {
      const company = await db.radarCompany.findFirst({
        where: { id: companyId, excludedAs: null },
        select: { id: true },
      });
      if (!company) return { error: "Not an account Radar tracks" };
      const note = text.trim();
      const row = await createAction({
        kind: "note",
        riskClass: "r2",
        status: "done_manually",
        companyId: company.id,
        payload: { text: note },
        summary: note.length > 120 ? `${note.slice(0, 119)}…` : note,
        actor: { userId: actor.userId, email: actor.email },
        conversationId: actor.conversationId,
      });
      return { actionId: row.id };
    },
  };
}
