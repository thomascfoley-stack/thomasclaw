import { zodSchema } from "ai";
import type { Tool } from "ai";
import { db } from "~/server/clients/db";
import { createAction, previewHashOf } from "~/server/radar/actions";
import { LINKEDIN_TOUCH_LABELS } from "~/server/radar/config";
import type { RadarToolActor } from "./actor";
import {
  radarProposeActionSchema,
  type RadarProposeActionInput,
} from "./radar-propose-action.schema";

const CONNECT_NOTE_MAX = 300;

export function createRadarProposeActionTool(
  actor: RadarToolActor,
): Tool<RadarProposeActionInput, Record<string, unknown>> {
  return {
    description:
      "Store a draft for the user to review and approve in Radar: an outreach email (subject + body) or a LinkedIn touch (comment, connection note under 300 characters, or message). Nothing is sent by this tool. Read radar_account first and answer the person's actual post.",
    inputSchema: zodSchema(radarProposeActionSchema),
    execute: async (input) => {
      const company = await db.radarCompany.findFirst({
        where: { id: input.companyId, excludedAs: null },
        select: { id: true, name: true },
      });
      if (!company) return { error: "Not an account Radar tracks" };
      const person = input.personId
        ? await db.radarPerson.findFirst({
            where: { id: input.personId, companyId: company.id },
            select: { id: true, name: true },
          })
        : null;
      if (input.personId && !person) {
        return { error: "That person is not at this account" };
      }
      const who = person?.name ?? input.to ?? "a contact";

      if (input.kind === "email_draft") {
        if (!input.subject?.trim() || !input.body?.trim()) {
          return { error: "An email draft needs a subject and a body" };
        }
        const subject = input.subject.trim();
        const body = input.body.trim();
        const row = await createAction({
          kind: "email_draft",
          riskClass: "r1",
          status: "draft",
          companyId: company.id,
          personId: person?.id ?? null,
          payload: {
            to: input.to ?? null,
            subject,
            body,
            rationale: input.rationale,
          },
          summary: `Email draft to ${who}: ${subject}`,
          actor: { userId: actor.userId, email: actor.email },
          previewHash: previewHashOf(`${subject}\n\n${body}`),
          conversationId: actor.conversationId,
          supersedesId: input.supersedesId ?? null,
        });
        return { actionId: row.id, kind: row.kind, status: row.status };
      }

      if (!input.touch || !input.text?.trim()) {
        return { error: "A LinkedIn touch needs a touch kind and its text" };
      }
      const text = input.text.trim();
      if (input.touch === "connect" && text.length > CONNECT_NOTE_MAX) {
        return {
          error: `A connection note must be under ${CONNECT_NOTE_MAX} characters (this one is ${text.length})`,
        };
      }
      const row = await createAction({
        kind: "linkedin_touch",
        riskClass: "r1",
        status: "draft",
        companyId: company.id,
        personId: person?.id ?? null,
        payload: {
          touch: input.touch,
          personName: person?.name ?? null,
          url: null,
          text,
        },
        summary: `${LINKEDIN_TOUCH_LABELS[input.touch]} draft · ${who}`,
        actor: { userId: actor.userId, email: actor.email },
        previewHash: previewHashOf(text),
        conversationId: actor.conversationId,
        supersedesId: input.supersedesId ?? null,
      });
      return { actionId: row.id, kind: row.kind, status: row.status };
    },
  };
}
