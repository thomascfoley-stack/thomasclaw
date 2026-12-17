import { generateText } from "ai";
import { after } from "next/server";
import { db } from "~/server/clients/db";
import {
  HydraError,
  hydraCollectionFor,
  hydraDeleteKnowledge,
  hydraIngestTextDocument,
  hydraQuery,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { HEARTBEAT_JOB_KIND } from "./agent-identity";
import {
  AGENT_PROFILE_ENTITY,
  PROFILE_SYSTEM_PROMPT,
  agentProfileHydraId,
  buildProfilePrompt,
  cleanProfile,
  fallbackProfile,
  profileInputsHash,
  profileRefreshDue,
  profilesFromHits,
  renderProfileDocument,
  type AgentProfileHit,
  type ProfileMaterial,
} from "./agent-profile";
import { resolveChatAgent } from "./chat-agent";
import { lightThinking } from "./model-traits";
import { resolveAgentModel } from "./resolve-model";
import { readSpaceSinceAsked } from "./space-read-since";
import { searchMemories } from "./tools/hydra-memory";

// Keeps each agent's profile current. The text is one knowledge document
// per agent in the user's HydraDB collection (stable id, upsert); Neon holds
// only when it was written and from which inputs (agent_profile). A profile
// is rewritten when the agent's identity or instructions change, and at most
// daily after the agent has worked.

const PROFILE_CALL_TIMEOUT_MS = 25_000;
const RECENT_REPLIES = 12;
const BUCKET_MEMORIES = 8;
const ALL_PROFILES = 50;
const LIST_QUERY = "agent profile: what each agent owns and knows";

export type ProfileRefresh = "refreshed" | "fresh" | "skipped" | "failed";

function replyText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return (content as Array<{ type?: unknown; text?: unknown }>)
    .flatMap((part) =>
      part?.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n")
    .trim();
}

async function writeProfile(
  instanceId: string,
  modelId: string,
  material: ProfileMaterial,
): Promise<string> {
  // No key for it yet: the plain profile.
  const model = await resolveAgentModel(instanceId, modelId).catch(() => null);
  if (!model) return fallbackProfile(material);
  try {
    const result = await generateText({
      model,
      system: PROFILE_SYSTEM_PROMPT,
      prompt: buildProfilePrompt(material),
      // Thinking counts toward this.
      maxOutputTokens: 16_000,
      ...lightThinking(modelId),
      maxRetries: 1,
      abortSignal: AbortSignal.timeout(PROFILE_CALL_TIMEOUT_MS),
    });
    const profile = cleanProfile(result.text);
    return profile || fallbackProfile(material);
  } catch (error) {
    console.error(
      `[agent-profile] model call failed, using the plain profile: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return fallbackProfile(material);
  }
}

// Rewrites one agent's profile if it is due. Never throws.
export async function refreshAgentProfile(params: {
  instanceId: string;
  conversationId: string;
  now?: Date;
}): Promise<ProfileRefresh> {
  if (!isHydraConfigured()) return "skipped";
  const now = params.now ?? new Date();
  const { instanceId, conversationId } = params;
  try {
    const conversation = await db.conversation.findFirst({
      where: {
        id: conversationId,
        instanceId,
        kind: "chat",
        isAgent: true,
        deletedAt: null,
      },
      select: {
        title: true,
        agentRole: true,
        agentInstructions: true,
        personalityId: true,
        memoryBucket: true,
        instance: {
          select: {
            activePersonalityId: true,
            activeMemoryBucket: true,
            anthropicModel: true,
          },
        },
      },
    });
    if (!conversation) return "skipped";

    const inputs = {
      name: conversation.title,
      role: conversation.agentRole,
      instructions: conversation.agentInstructions,
      bucket: resolveChatAgent(conversation, conversation.instance)
        .memoryBucket,
    };
    const inputsHash = profileInputsHash(inputs);
    const row = await db.agentProfile.findUnique({
      where: { conversationId },
      select: { inputsHash: true, refreshedAt: true },
    });
    if (!profileRefreshDue(row, inputsHash, now)) return "fresh";

    // Claim the rewrite, so two runs finishing together write it once.
    if (row) {
      const claimed = await db.agentProfile.updateMany({
        where: { conversationId, refreshedAt: row.refreshedAt },
        data: { refreshedAt: now, inputsHash },
      });
      if (claimed.count === 0) return "fresh";
    } else {
      const created = await db.agentProfile
        .create({
          data: { instanceId, conversationId, inputsHash, refreshedAt: now },
          select: { id: true },
        })
        .catch(() => null);
      if (!created) return "fresh";
    }

    try {
      const [memories, replies, jobs, held] = await Promise.all([
        searchMemories({
          instanceId,
          query: [inputs.name, inputs.role, inputs.instructions]
            .filter(Boolean)
            .join(" ")
            .slice(0, 600),
          buckets: [inputs.bucket],
          limit: BUCKET_MEMORIES,
          mode: "fast",
        })
          .then((found) => found.map((memory) => memory.content))
          .catch(() => []),
        db.message.findMany({
          where: {
            conversationId,
            role: "assistant",
            messageType: "regular",
            memoryOff: false,
          },
          orderBy: { createdAt: "desc" },
          take: RECENT_REPLIES,
          select: { content: true },
        }),
        db.cronJob.findMany({
          where: {
            instanceId,
            conversationId,
            kind: { not: HEARTBEAT_JOB_KIND },
          },
          select: { prompt: true },
          take: 10,
        }),
        // Other agents read the profile: what waits for the person's word
        // (space-send-check.ts) stays out of it.
        readSpaceSinceAsked([conversationId]),
      ]);
      const profile = await writeProfile(
        instanceId,
        conversation.instance.anthropicModel,
        {
          ...inputs,
          memories,
          recentWork: (held ? [] : replies)
            .map((reply) => replyText(reply.content))
            .filter((text) => text.length > 0),
          jobs: jobs.map((job) => job.prompt),
        },
      );
      await hydraIngestTextDocument({
        collection: hydraCollectionFor(instanceId),
        source: renderProfileDocument({
          conversationId,
          name: inputs.name,
          role: inputs.role,
          profile,
          at: now,
        }),
      });
      return "refreshed";
    } catch (error) {
      // Give the claim back so the agent's next run tries again.
      await (
        row
          ? db.agentProfile.updateMany({
              where: { conversationId, refreshedAt: now },
              data: {
                refreshedAt: row.refreshedAt,
                inputsHash: row.inputsHash,
              },
            })
          : db.agentProfile.deleteMany({
              where: { conversationId, refreshedAt: now },
            })
      ).catch(() => undefined);
      throw error;
    }
  } catch (error) {
    console.error(
      `[agent-profile] refresh failed for ${conversationId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
    return "failed";
  }
}

// After a mutation's response (the agent was created or edited): the
// request doesn't wait on the model or on HydraDB.
export function scheduleAgentProfileRefresh(
  instanceId: string,
  conversationId: string,
): void {
  if (!isHydraConfigured()) return;
  const run = () =>
    refreshAgentProfile({ instanceId, conversationId }).then(() => undefined);
  try {
    after(run);
  } catch {
    // Outside a request scope (the agent runtime, tests): run detached.
    void run();
  }
}

// Every profile in the account, by agent (conversation id). With a topic the
// relevance says how well each agent fits it. Throws when HydraDB does;
// callers decide whether that is worth telling anyone.
export async function readAgentProfiles(
  instanceId: string,
  topic?: string,
): Promise<Map<string, AgentProfileHit>> {
  if (!isHydraConfigured()) return new Map();
  const collection = hydraCollectionFor(instanceId);
  const query = topic?.trim() ? topic.trim() : LIST_QUERY;
  const run = (filtered: boolean) =>
    hydraQuery({
      query,
      type: "knowledge",
      collection,
      mode: "fast",
      maxResults: ALL_PROFILES,
      ...(filtered
        ? { additionalMetadataFilter: { entity: AGENT_PROFILE_ENTITY } }
        : {}),
    }).then((result) => result.hits);
  const hits = await run(true).catch((error: Error) => {
    // HydraDB refused the filter: profilesFromHits narrows by document id.
    if (!(error instanceof HydraError && error.status === 400)) throw error;
    return run(false);
  });
  return profilesFromHits(hits);
}

// The agent is gone: so is its profile. Best effort, never throws.
export async function forgetAgentProfile(
  instanceId: string,
  conversationId: string,
): Promise<void> {
  if (!isHydraConfigured()) return;
  await hydraDeleteKnowledge({
    collection: hydraCollectionFor(instanceId),
    ids: [agentProfileHydraId(conversationId)],
  }).catch((error: Error) => {
    if (error instanceof HydraError && error.status === 404) return;
    console.error(
      `[agent-profile] couldn't delete the profile of ${conversationId}: ${error.message}`,
    );
  });
}
