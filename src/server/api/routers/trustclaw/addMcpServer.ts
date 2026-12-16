import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { encryptSecret } from "~/server/clients/crypto";
import {
  buildMcpHeaders,
  describeMcpFailure,
  encodeMcpHeaders,
  validateMcpServer,
} from "~/server/clients/mcp";
import { addMcpServerInput } from "./addMcpServer.schema";

export const addMcpServer = protectedProcedure
  .input(addMcpServerInput)
  .mutation(async ({ ctx, input }) => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }

    const headers = buildMcpHeaders(input);

    // Connect for real before saving so a bad URL fails fast with feedback.
    let toolCount: number;
    try {
      toolCount = await validateMcpServer(input.url, headers);
    } catch (error) {
      console.error(
        "[mcp] adding a server failed:",
        error instanceof Error ? error.message.slice(0, 300) : error,
      );
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: describeMcpFailure(error, Object.keys(headers).length > 0),
      });
    }

    const server = await db.mcpServer.create({
      data: {
        instanceId: instance.id,
        label: input.label,
        url: encryptSecret(input.url),
        headers: encodeMcpHeaders(headers),
      },
      select: { id: true, label: true },
    });

    recordActivity(instance.id, {
      kind: "integration",
      key: `mcp_${server.id}`,
      title: `Added MCP server "${server.label}" (${toolCount} tools)`,
    });
    return { ...server, toolCount };
  });
