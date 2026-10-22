import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { recordActivity } from "./activity-memory";
import { encryptSecret } from "~/server/clients/crypto";
import {
  buildMcpHeaders,
  encodeMcpHeaders,
  isMcpAuthError,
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
      const detail = error instanceof Error ? error.message : "unknown error";
      const hint = isMcpAuthError(error)
        ? Object.keys(headers).length > 0
          ? "The server rejected the credentials - check the token or header."
          : "The server wants credentials - add its bearer token or API-key header."
        : "Double-check the URL.";
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Couldn't connect to that MCP server (${detail}). ${hint}`,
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
