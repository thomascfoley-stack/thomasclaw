// Classifies Composio tool slugs for the space send check: which slugs only
// read (plus a Gmail draft, which leaves nothing the user hasn't reviewed)
// and which change something outside the app.

const EXPLICIT_READS = new Set([
  "GMAIL_GET_PROFILE",
  "GMAIL_FETCH_EMAILS",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GMAIL_FETCH_MESSAGE_BY_THREAD_ID",
  "GMAIL_LIST_THREADS",
  "GMAIL_LIST_LABELS",
  "GMAIL_LIST_DRAFTS",
  "GMAIL_SEARCH_PEOPLE",
  "GMAIL_GET_CONTACTS",
  "GMAIL_GET_ATTACHMENT",
  "GMAIL_CREATE_EMAIL_DRAFT",
  "GOOGLECALENDAR_EVENTS_LIST",
  "GOOGLECALENDAR_FIND_EVENT",
  "GOOGLECALENDAR_FIND_FREE_SLOTS",
  "GOOGLECALENDAR_LIST_CALENDARS",
  "GOOGLECALENDAR_GET_CALENDAR",
  "GOOGLECALENDAR_GET_CURRENT_DATE_TIME",
]);

const READ_PATTERN =
  /_(GET|LIST|FETCH|SEARCH|FIND|RETRIEVE|READ|LOOKUP|QUERY|DOWNLOAD|EXPORT|HISTORY|CHECK|COUNT|DESCRIBE|VIEW)(_|$)/;
const WRITE_PATTERN =
  /(SEND|CREATE|UPDATE|DELETE|REMOVE|POST|REPLY|ADD|MOVE|PATCH|SET_|UPLOAD|INVITE|ARCHIVE|MARK|TRASH|FORWARD|INSERT|MODIFY|WRITE|EXECUTE|RUN_|PUBLISH|SUBSCRIBE|BOOK|PAY|PURCHASE|TRANSFER|SCHEDULE|ACCEPT|DECLINE|CANCEL|SHARE|GRANT|REVOKE|EDIT|RENAME|COPY|IMPORT|SYNC_|TRIGGER|ENABLE|DISABLE|START|STOP|RESTART|KILL|CLEAR|RESET|PURGE|JOIN|LEAVE|KICK|BAN|ASSIGN|CLOSE|OPEN_|MERGE|APPROVE|REJECT|SUBMIT|ORDER|CHECKOUT|WITHDRAW|DEPOSIT|REFUND|CHARGE)/;

// A read: the explicit list, or any slug that looks like a read and not
// like a write. Everything else, including anything unrecognised, is a write.
export function isReadSlug(slug: string): boolean {
  const upper = slug.trim().toUpperCase();
  if (upper.length === 0) return false;
  if (EXPLICIT_READS.has(upper)) return true;
  if (WRITE_PATTERN.test(upper)) return false;
  return READ_PATTERN.test(upper);
}

const SLUG_KEYS = new Set(["tool_slug", "toolslug", "slug", "tool"]);
const MAX_WALK_DEPTH = 6;

function isRecord(value: object): value is Record<string, object | string> {
  return !Array.isArray(value);
}

// Collects every slug-looking string under the known keys of an execute
// input, however the Tool Router nests the batch.
export function collectToolSlugs(input: object, depth = 0): string[] {
  if (depth > MAX_WALK_DEPTH) return [];
  const found: string[] = [];
  if (Array.isArray(input)) {
    for (const entry of input as (object | string | null)[]) {
      if (entry && typeof entry === "object")
        found.push(...collectToolSlugs(entry, depth + 1));
    }
    return found;
  }
  if (!isRecord(input)) return found;
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === "string") {
      if (SLUG_KEYS.has(key.toLowerCase())) found.push(value);
    } else if (value && typeof value === "object") {
      found.push(...collectToolSlugs(value, depth + 1));
    }
  }
  return found;
}
