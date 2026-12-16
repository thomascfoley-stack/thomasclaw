// Memory built into the app's own database: what a person's agent or a shared
// space remembers (memories) and has been given to read (documents).
export { excerpt } from "./excerpt";
export { foldForSearch } from "./fold";
export { type ItemBeginning, itemBeginnings, itemsFromChats } from "./graph";
export type { ItemKind, MemoryItemInfo, MemoryMetadata } from "./items";
export {
  AUTO_LIMIT_BYTES,
  AUTO_LIMIT_ITEMS,
  LIMIT_MESSAGES,
  MAX_DOCUMENT_CHARS,
  MAX_MEMORY_CHARS,
  MemoryLimitError,
  OWNER_LIMIT_BYTES,
  OWNER_LIMIT_ITEMS,
} from "./limits";
export { copyForEverybody } from "./own-index/background";
export {
  connectOwnIndex,
  disconnectOwnIndex,
  ownIndexStatus,
  type OwnIndexStatus,
  startOwnCopy,
} from "./own-index/settings";
export {
  instanceOwner,
  type MemoryClient,
  type MemoryOwner,
  MemoryOwnerGoneError,
  spaceOwner,
  withOwnerTransaction,
} from "./owner";
export { titleFrom } from "./passages";
export {
  getItems,
  listMemories,
  memoriesAfter,
  type MemoryPage,
  type StoredItem,
  storedIds,
  usedBuckets,
} from "./read";
export { type Recall, recallBoth, recallMemories } from "./recall";
export { type MemoryHit, searchItems, type SearchOptions } from "./search";
export {
  moveBucket,
  type NewDocument,
  type NewMemory,
  removeItems,
  saveDocuments,
  type SavedDocument,
  saveMemoryItem,
} from "./store";
export { type MemoryUsage, memoryUsage } from "./usage";
