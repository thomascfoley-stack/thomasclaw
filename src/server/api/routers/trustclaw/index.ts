import { router } from "~/server/api/trpc";
import { getInstance } from "./getInstance";
import { getSignInWays } from "./getSignInWays";
import { getStatus } from "./getStatus";
import { createInstance } from "./createInstance";
import { updateSettings } from "./updateSettings";
import { deleteInstance } from "./deleteInstance";
import { linkTelegram } from "./linkTelegram";
import { unlinkTelegram } from "./unlinkTelegram";
import { getAutoRuns } from "./getAutoRuns";
import { getCronJobs } from "./getCronJobs";
import { getCronRuns } from "./getCronRuns";
import { toggleCronJob } from "./toggleCronJob";
import { createCronJob } from "./createCronJob";
import { deleteCronJob } from "./deleteCronJob";
import { runCronJobNow } from "./runCronJobNow";
import { runCronJobOnce } from "./runCronJobOnce";
import { getHistory } from "./getHistory";
import { getStreamingMessage } from "./getStreamingMessage";
import { getMemories } from "./getMemories";
import { getMemoryUsage } from "./getMemoryUsage";
import { deleteMemory } from "./deleteMemory";
import { saveMemory } from "./saveMemory";
import { getHydraGraph } from "./getHydraGraph";
import { getMemoryEntity } from "./getMemoryEntity";
import { getKnowledgeSources } from "./getKnowledgeSources";
import { uploadKnowledgeFile } from "./uploadKnowledgeFile";
import { addKnowledgeUrl } from "./addKnowledgeUrl";
import { deleteKnowledgeSource } from "./deleteKnowledgeSource";
import { resyncKnowledgeSource } from "./resyncKnowledgeSource";
import { setKnowledgeSourceSync } from "./setKnowledgeSourceSync";
import { getKnowledgeDownloadUrl } from "./getKnowledgeDownloadUrl";
import { getPersonalities } from "./getPersonalities";
import { createPersonality } from "./createPersonality";
import { updatePersonality } from "./updatePersonality";
import { deletePersonality } from "./deletePersonality";
import { getConversations } from "./getConversations";
import { createConversation } from "./createConversation";
import { setActiveConversation } from "./setActiveConversation";
import { createAgent } from "./createAgent";
import { updateAgent } from "./updateAgent";
import { reorderAgents } from "./reorderAgents";
import { getAgentWork } from "./getAgentWork";
import { getAgentProfile } from "./getAgentProfile";
import { getHandoff } from "./getHandoff";
import { getNeedsYou } from "./getNeedsYou";
import { resolveAgentFlag } from "./resolveAgentFlag";
import { getAgentTeam } from "./getAgentTeam";
import { getAgentReview } from "./getAgentReview";
import { setAgentTeamSettings } from "./setAgentTeamSettings";
import { rejectInstructionProposal } from "./rejectInstructionProposal";
import { deleteAgent } from "./deleteAgent";
import { deleteAvatar } from "./deleteAvatar";
import { restoreAgent } from "./restoreAgent";
import { getDeletedAgents } from "./getDeletedAgents";
import { getAgentActivity } from "./getAgentActivity";
import { openQuickChat } from "./openQuickChat";
import { createGroupConversation } from "./createGroupConversation";
import { startThread } from "./startThread";
import { getThreads } from "./getThreads";
import { setConversationAgent } from "./setConversationAgent";
import { renameConversation } from "./renameConversation";
import { deleteConversation } from "./deleteConversation";
import { getIntegrationAuthLinks } from "./getIntegrationAuthLinks";
import { saveOnboardingState } from "./saveOnboardingState";
import { removeEmptyAccount } from "./removeEmptyAccount";
import { restartOnboarding } from "./restartOnboarding";
import { completeOnboarding } from "./completeOnboarding";
import { checkConnectionStatus } from "./checkConnectionStatus";
import { getComposioKeyStatus } from "./getComposioKeyStatus";
import { setComposioApiKey } from "./setComposioApiKey";
import { clearComposioApiKey } from "./clearComposioApiKey";
import { getAnthropicKeyStatus } from "./getAnthropicKeyStatus";
import { setAnthropicApiKey } from "./setAnthropicApiKey";
import { clearAnthropicApiKey } from "./clearAnthropicApiKey";
import { getHydraKeyStatus } from "./getHydraKeyStatus";
import { setHydraApiKey } from "./setHydraApiKey";
import { clearHydraApiKey } from "./clearHydraApiKey";
import { startHydraCopy } from "./startHydraCopy";
import { getHarnessConnections } from "./getHarnessConnections";
import { connectClaudeCode } from "./connectClaudeCode";
import { disconnectHarness } from "./disconnectHarness";
import { startCodexPairing } from "./startCodexPairing";
import { getVoiceKeyStatus } from "./getVoiceKeyStatus";
import { setVoiceApiKey } from "./setVoiceApiKey";
import { clearVoiceApiKey } from "./clearVoiceApiKey";
import { setVoiceId } from "./setVoiceId";
import { getBuckets } from "./getBuckets";
import { createBucket } from "./createBucket";
import { updateBucket } from "./updateBucket";
import { deleteBucket } from "./deleteBucket";
import { getCustomModels } from "./getCustomModels";
import { getClaudeModels } from "./getClaudeModels";
import { connectProvider } from "./connectProvider";
import { getCompanyModels } from "./getCompanyModels";
import { addCustomModel } from "./addCustomModel";
import { deleteCustomModel } from "./deleteCustomModel";
import { getMcpServers } from "./getMcpServers";
import { addMcpServer } from "./addMcpServer";
import { removeMcpServer } from "./removeMcpServer";
import { saveConversationToBucket } from "./saveConversationToBucket";
import { getSkills } from "./getSkills";
import { readAvatarPart } from "./readAvatarPart";
import { generateSkill } from "./generateSkill";
import { getAvatars } from "./getAvatars";
import { saveAvatar } from "./saveAvatar";
import { createSkill } from "./createSkill";
import { updateSkill } from "./updateSkill";
import { deleteSkill } from "./deleteSkill";
import { toggleSkill } from "./toggleSkill";

export const trustclawRouter = router({
  getInstance,
  getSignInWays,
  getStatus,
  createInstance,
  updateSettings,
  deleteInstance,
  linkTelegram,
  unlinkTelegram,
  getAutoRuns,
  getCronJobs,
  getCronRuns,
  toggleCronJob,
  createCronJob,
  deleteCronJob,
  runCronJobNow,
  runCronJobOnce,
  getHistory,
  getStreamingMessage,
  getMemories,
  getMemoryUsage,
  deleteMemory,
  saveMemory,
  getHydraGraph,
  getMemoryEntity,
  getKnowledgeSources,
  uploadKnowledgeFile,
  addKnowledgeUrl,
  deleteKnowledgeSource,
  resyncKnowledgeSource,
  setKnowledgeSourceSync,
  getKnowledgeDownloadUrl,
  getPersonalities,
  createPersonality,
  updatePersonality,
  deletePersonality,
  getConversations,
  createConversation,
  setActiveConversation,
  renameConversation,
  setConversationAgent,
  createGroupConversation,
  startThread,
  getThreads,
  createAgent,
  updateAgent,
  reorderAgents,
  getAgentWork,
  getAgentProfile,
  getHandoff,
  getAgentActivity,
  deleteAgent,
  deleteAvatar,
  restoreAgent,
  getDeletedAgents,
  getNeedsYou,
  resolveAgentFlag,
  getAgentTeam,
  getAgentReview,
  setAgentTeamSettings,
  rejectInstructionProposal,
  openQuickChat,
  deleteConversation,
  getIntegrationAuthLinks,
  saveOnboardingState,
  removeEmptyAccount,
  restartOnboarding,
  completeOnboarding,
  checkConnectionStatus,
  getComposioKeyStatus,
  setComposioApiKey,
  clearComposioApiKey,
  getAnthropicKeyStatus,
  setAnthropicApiKey,
  clearAnthropicApiKey,
  getHydraKeyStatus,
  setHydraApiKey,
  clearHydraApiKey,
  startHydraCopy,
  getHarnessConnections,
  connectClaudeCode,
  disconnectHarness,
  startCodexPairing,
  getVoiceKeyStatus,
  setVoiceApiKey,
  clearVoiceApiKey,
  setVoiceId,
  getBuckets,
  createBucket,
  updateBucket,
  deleteBucket,
  getCustomModels,
  getClaudeModels,
  connectProvider,
  getCompanyModels,
  addCustomModel,
  deleteCustomModel,
  getMcpServers,
  addMcpServer,
  removeMcpServer,
  saveConversationToBucket,
  getSkills,
  readAvatarPart,
  generateSkill,
  getAvatars,
  saveAvatar,
  createSkill,
  updateSkill,
  deleteSkill,
  toggleSkill,
});
