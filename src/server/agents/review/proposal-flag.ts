import "server-only";
import { db } from "~/server/clients/db";
import { PROPOSALS_FLAG_TITLE } from "./proposals";

// Once the user has answered every suggestion, the Needs-you item that
// announced them is done too. Best-effort: never throws.
export async function clearProposalsFlag(conversationId: string): Promise<void> {
  try {
    const pending = await db.agentInstructionProposal.count({
      where: { conversationId, status: "pending" },
    });
    if (pending > 0) return;
    await db.agentFlag.updateMany({
      where: { conversationId, resolvedAt: null, title: PROPOSALS_FLAG_TITLE },
      data: { resolvedAt: new Date() },
    });
  } catch (error) {
    console.error(
      `[agents] couldn't clear the suggestions flag: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
