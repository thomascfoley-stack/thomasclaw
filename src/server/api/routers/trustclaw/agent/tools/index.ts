import type { ToolSet } from "ai";
import { createMemorySaveTool } from "./memory-save";
import { createMemorySearchTool } from "./memory-search";
import { createScheduleTool } from "./schedule";
import { createGenerateImageTool } from "./generate-image";
import { createHydraSearchTool } from "./hydra-search";
import { createHydraRelationsTool } from "./hydra-relations";
import { createHydraRememberTool } from "./hydra-remember";
import { isHydraConfigured } from "~/server/clients/hydradb";
export { searchMemoriesForContext, getBucketMemories } from "./memory-search";

interface CustomToolOptions {
  activeBucket?: string;
  // When true, memory tools are omitted entirely (incognito chats neither
  // recall nor write to the long-term memory store).
  incognito?: boolean;
  // Override for tests. Defaults to isHydraConfigured() (env-driven).
  hydra?: boolean;
}

export function createCustomTools(
  instanceId: string,
  userTimezone = "UTC",
  options: CustomToolOptions = {},
): ToolSet {
  const { activeBucket, incognito = false } = options;
  const hydra = options.hydra ?? isHydraConfigured();

  const tools: ToolSet = {
    schedule: createScheduleTool(instanceId, userTimezone),
    generate_image: createGenerateImageTool(instanceId),
  };

  if (!incognito) {
    tools.memory_save = createMemorySaveTool(instanceId, activeBucket);
    tools.memory_search = createMemorySearchTool(instanceId, activeBucket);
  }

  // HydraDB tools exist only when the deploy is configured for it. Search and
  // graph traversal are read-only and stay on in incognito; the write path
  // follows the same rule as memory_save and is dropped there.
  if (hydra) {
    tools.hydra_search = createHydraSearchTool(instanceId);
    tools.hydra_relations = createHydraRelationsTool(instanceId);
    if (!incognito) {
      tools.hydra_remember = createHydraRememberTool(instanceId);
    }
  }

  return tools;
}
