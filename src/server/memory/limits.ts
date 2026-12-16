// Only constants and words, so that screens can import this file.

export const MB = 1024 * 1024;

export const MAX_MEMORY_CHARS = 8_000;
export const MAX_DOCUMENT_CHARS = 300_000;
// Longer ids don't fit in the index.
export const MAX_ID_CHARS = 500;
export const MAX_URL_CHARS = 2_048;
// All the tags of one item, as JSON.
export const MAX_TAGS_CHARS = 2_000;

// What one person (or one space) can keep. The bytes are the text and what is
// stored next to it for searching, which is nothing for plain English and a
// second copy for other languages.
export const OWNER_LIMIT_BYTES = 10 * MB;
export const OWNER_LIMIT_ITEMS = 5_000;

// What machine feeds can add on top of that. Past it the oldest are dropped.
export const AUTO_LIMIT_BYTES = 3 * MB;
export const AUTO_LIMIT_ITEMS = 1_500;

// Everybody's memory shares one small database with the chats, which must
// never fail to save because of it. At the limit new files and feeds are
// refused; memories, which are small, have some more on top of it.
export const DEFAULT_SITE_LIMIT_MB = 250;
export const SITE_MARGIN_MB = 75;

// A save refused because there is no room. The message is shown as it is.
export class MemoryLimitError extends Error {
  override readonly name = "MemoryLimitError";
}

export const LIMIT_MESSAGES = {
  ownerBytes: `Memory is full: all of its ${OWNER_LIMIT_BYTES / MB} MB are used. Delete some files or memories you no longer need, then try again.`,
  ownerItems: `Memory is full: it holds ${OWNER_LIMIT_ITEMS.toLocaleString("en-US")} items. Delete some you no longer need, then try again.`,
  site: "There's no room for new files on this site right now. Saving a memory still works.",
  siteFull:
    "There's no room left for memory on this site right now, so nothing new can be saved to it. Chats still work.",
  autoOld: "Older than everything that is kept, so it was dropped.",
  noText: "There is no text in it.",
  longId: `Its id is longer than ${MAX_ID_CHARS} characters.`,
  longUrl: `Its link is longer than ${MAX_URL_CHARS.toLocaleString("en-US")} characters.`,
  longTags: "It has too many tags.",
} as const;
