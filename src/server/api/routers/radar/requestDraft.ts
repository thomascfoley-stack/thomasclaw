import { TRPCError } from "@trpc/server";
import { after } from "next/server";
import { radarProcedure } from "~/server/api/trpc";
import {
  markRunEnded,
  tryClaimRun,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import { db } from "~/server/clients/db";
import {
  buildDraftRequestMessage,
  radarConversationTitle,
} from "~/server/radar/outreach-prompt";
import { runAgent } from "~/server/workers/agent-runner";
import { requestDraftInput } from "./requestDraft.schema";

// "Draft email" / "Draft text" from the account sheet (docs/
// radar-redesign-plan.md 6.4): starts the user's own agent on a per-account
// conversation with a hidden request. The agent reads the account with its
// Radar tools and stores the draft through radar_propose_action; the sheet
// polls getAccount until it appears.
export const requestDraft = radarProcedure
  .input(requestDraftInput)
  .mutation(async ({ ctx, input }) => {
    const me = ctx.session.user;
    if (input.kind === "linkedin_touch" && !input.touch) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Pick which LinkedIn touch to draft",
      });
    }
    const [instance, company] = await Promise.all([
      db.composioClawInstance.findUnique({
        where: { userId: me.id },
        select: { id: true },
      }),
      db.radarCompany.findFirst({
        where: { id: input.companyId, excludedAs: null },
        select: { id: true, name: true },
      }),
    ]);
    if (!instance) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Set up your assistant first (open Chat once)",
      });
    }
    if (!company) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Company not found" });
    }
    const person = input.personId
      ? await db.radarPerson.findFirst({
          where: { id: input.personId, companyId: company.id },
          select: { id: true, name: true, title: true },
        })
      : null;
    if (input.personId && !person) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That person is not at this account",
      });
    }

    const title = radarConversationTitle(company.name);
    const conversation =
      (await db.conversation.findFirst({
        where: { instanceId: instance.id, title },
        select: { id: true },
      })) ??
      (await db.conversation.create({
        data: { instanceId: instance.id, title },
        select: { id: true },
      }));

    const claim = await tryClaimRun(conversation.id);
    if (!claim) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "A draft is already being written for this account",
      });
    }

    const instructions = input.instructions?.trim() ?? "";
    const userMessage = buildDraftRequestMessage({
      kind: input.kind,
      companyId: company.id,
      companyName: company.name,
      person,
      touch: input.touch ?? null,
      instructions: instructions.length > 0 ? instructions : null,
      supersedesId: input.supersedesId ?? null,
    });

    const run = async () => {
      try {
        await runAgent({
          instanceId: instance.id,
          conversationId: conversation.id,
          source: "web",
          userMessage,
          userMessageType: "hidden",
          abortSignal: claim.controller.signal,
        });
      } catch (error) {
        console.error(
          `[radar/draft] run failed for ${company.id}:`,
          error instanceof Error ? error.message : error,
        );
      } finally {
        await markRunEnded(conversation.id, claim.claimedAt);
      }
    };
    try {
      after(run);
    } catch {
      // Outside a request scope (tests): run detached.
      void run();
    }

    return { conversationId: conversation.id };
  });
