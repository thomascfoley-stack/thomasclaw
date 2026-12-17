import type { ToolSet } from "ai";
import { createMemorySaveTool } from "./memory-save";
import { createMemoryDeleteTool } from "./memory-delete";
import { createAskAgentTool, type AskAgentContext } from "./ask-agent";
import { createListAgentsTool } from "./list-agents";
import { createDelegateToAgentTool } from "./delegate-to-agent";
import { createFlagForUserTool } from "./flag-for-user";
import { createMemorySearchTool } from "./memory-search";
import { createScheduleTool } from "./schedule";
import { createGenerateImageTool } from "./generate-image";
import { createHydraSearchTool } from "./hydra-search";
import { createHydraRelationsTool } from "./hydra-relations";
import { createKnowledgeIngestTool } from "./knowledge-ingest";
import { createKnowledgeAddUrlTool } from "./knowledge-add-url";
import { createOfficeStatusTool } from "./office-status";
import { createSmokeBreakIdeasTool } from "./smoke-break-ideas";
import { createSpaceSearchTool } from "./space-search";
import { createCompanyBrainShareTool } from "./company-brain-share";
import { createDailyBriefTool } from "./daily-brief";
import { createSourcesStatusTool } from "./sources-status";
import { isHydraConfigured } from "~/server/clients/hydradb";
import type { OnChatsRead } from "../space-read-since";
import type { RadarToolActor } from "./radar/actor";
import { createRadarAccountTool } from "./radar/radar-account";
import { createRadarAddCompetitorTool } from "./radar/radar-add-competitor";
import { createRadarCompetitorsTool } from "./radar/radar-competitors";
import { createRadarMarkAccountTool } from "./radar/radar-mark-account";
import { createRadarNoteTool } from "./radar/radar-note";
import { createRadarProposeActionTool } from "./radar/radar-propose-action";
import { createRadarQueueTool } from "./radar/radar-queue";
import { createRadarSearchTool } from "./radar/radar-search";

interface CustomToolOptions {
  activeBucket?: string;
  // The chat this run is in, and from when on its messages are in the run's
  // context: memories are saved with it, and a search leaves those out.
  chat?: { conversationId: string; since: Date };
  // Told which chats a result quotes. When one holds what was read in a space,
  // it arms the run's send check and gives the mark for the result.
  onChatsRead?: OnChatsRead;
  // When true, everything that saves to or searches the user's memory, files
  // and earlier chats is omitted.
  incognito?: boolean;
  // False when this request explicitly turned memory off (memoryOptOut): the
  // memory tools go, and hydra_search covers only documents.
  memory?: boolean;
  // Override for tests. Defaults to isHydraConfigured() (env-driven).
  hydra?: boolean;
  // Competitor Deal Radar tools, only for users who pass the Radar gate
  // (docs/radar-redesign-plan.md 6.4). Null = no Radar tools.
  radar?: RadarToolActor | null;
  // The spaces the user is in (docs/bot-office.md, Spaces): adds
  // space_search, whose first call arms the run's send check (onRead).
  spaces?: {
    userId: string;
    userName: string;
    spaces: { id: string; name: string; company: boolean }[];
    onRead: () => void;
    isPrivate: () => boolean;
  } | null;
  // The account the run belongs to: adds daily_brief (today's calendar and
  // an inbox sample sorted by the triage rules, read with the user's own
  // connections).
  userId?: string;
  // An employee with connected sources (Settings > Memory and knowledge):
  // adds sources_status.
  sources?: boolean;
  // An employee (src/server/company/access.ts): adds company_brain_share.
  companyMember?: {
    id: string;
    email: string;
    emailVerified: boolean;
    name: string;
  } | null;
  // The chat this run is in: adds ask_agent and list_agents, so it can
  // consult the user's other chats. Null where that isn't allowed.
  agents?: AskAgentContext | null;
  // Adds delegate_to_agent next to ask_agent: handing work to another agent,
  // which then acts on its own. The run setup turns it off for consult,
  // heartbeat and delegated runs.
  delegate?: boolean;
  // Set when the run is in an agent's own thread: adds flag_for_user, and
  // schedules created there belong to that agent.
  agentThread?: { conversationId: string } | null;
}

export function createCustomTools(
  instanceId: string,
  userTimezone = "UTC",
  options: CustomToolOptions = {},
): ToolSet {
  const {
    activeBucket,
    chat,
    onChatsRead,
    incognito = false,
    memory = true,
    radar = null,
    spaces = null,
    companyMember = null,
    userId,
    sources = false,
    agents = null,
    delegate = false,
    agentThread = null,
  } = options;
  const hydra = options.hydra ?? isHydraConfigured();

  const tools: ToolSet = {
    schedule: createScheduleTool(
      instanceId,
      userTimezone,
      agentThread?.conversationId,
    ),
    generate_image: createGenerateImageTool(instanceId),
    // Reads of the user's own agents (status, and the ideas from their
    // smoke break) - on in incognito too.
    office_status: createOfficeStatusTool(instanceId, onChatsRead),
    smoke_break_ideas: createSmokeBreakIdeasTool(instanceId),
  };

  // Reads through the user's own connections and the sources ledger - on in
  // incognito like the other reads.
  if (userId) tools.daily_brief = createDailyBriefTool(userId);
  if (sources) tools.sources_status = createSourcesStatusTool(instanceId);
  if (agentThread) {
    tools.flag_for_user = createFlagForUserTool(
      instanceId,
      agentThread.conversationId,
    );
  }

  // Asking another agent writes into that agent's thread, so it follows
  // the incognito rule for writes.
  if (agents) {
    tools.list_agents = createListAgentsTool(instanceId, agents);
    if (!incognito) {
      tools.ask_agent = createAskAgentTool(instanceId, agents);
      if (delegate) {
        tools.delegate_to_agent = createDelegateToAgentTool(instanceId, agents);
      }
    }
  }

  // Incognito reads and writes none of this.
  if (!incognito) {
    if (memory) {
      tools.memory_save = createMemorySaveTool(
        instanceId,
        activeBucket,
        chat?.conversationId,
      );
      tools.memory_search = createMemorySearchTool(
        instanceId,
        activeBucket,
        userTimezone,
      );
      tools.memory_delete = createMemoryDeleteTool(instanceId);
      // The graph, which only HydraDB has, connects memories too.
      if (hydra) tools.hydra_relations = createHydraRelationsTool(instanceId);
    }
    tools.hydra_search = createHydraSearchTool(instanceId, {
      memory,
      seen: chat,
      onChatsRead,
    });
    tools.knowledge_ingest = createKnowledgeIngestTool(instanceId);
    tools.knowledge_add_url = createKnowledgeAddUrlTool(instanceId);
  }

  // Shared memory doesn't need HydraDB. Sharing is a write.
  if (spaces && spaces.spaces.length > 0) {
    tools.space_search = createSpaceSearchTool(spaces);
  }
  if (companyMember && !incognito) {
    tools.company_brain_share = createCompanyBrainShareTool(companyMember);
  }

  // Radar reads are fine in incognito (the dataset is the team's, not the
  // user's memory); the drafts and notes it writes are Radar history, not
  // memory, so they stay on too.
  if (radar) {
    Object.assign(tools, createRadarReadTools(hydra));
    tools.radar_propose_action = createRadarProposeActionTool(radar);
    tools.radar_note = createRadarNoteTool(radar);
    // Adding a competitor is a write (a row plus an Apify roster scan).
    if (!incognito) {
      tools.radar_add_competitor = createRadarAddCompetitorTool(radar);
      tools.radar_mark_account = createRadarMarkAccountTool(radar);
    }
  }

  return tools;
}

// Radar's read-only tools, for a caller already past the Radar gate.
function createRadarReadTools(hydra: boolean): ToolSet {
  const tools: ToolSet = {
    radar_queue: createRadarQueueTool(),
    radar_account: createRadarAccountTool(),
    radar_competitors: createRadarCompetitorsTool(),
  };
  // Radar's HydraDB mirror (the team's shared collection, nothing personal): a
  // read, so it stays on in incognito.
  if (hydra) tools.radar_search = createRadarSearchTool();
  return tools;
}
