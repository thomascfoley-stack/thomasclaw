import type { ToolSet } from "ai";

// Capability boundary for the Assistant thread. Two layers: the Composio
// session is created with a restricted config, and every call that reaches
// the Tool Router's execute meta-tool is checked here against the same
// policy, so a provider-side config change can't widen what runs.

// Reads the Assistant relies on, plus the single write it is allowed: a
// Gmail draft (never a send).
const EXPLICIT_ALLOW = new Set([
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

export const ASSISTANT_GMAIL_TOOLS = [...EXPLICIT_ALLOW].filter((slug) =>
  slug.startsWith("GMAIL_"),
);
export const ASSISTANT_CALENDAR_TOOLS = [...EXPLICIT_ALLOW].filter((slug) =>
  slug.startsWith("GOOGLECALENDAR_"),
);

const READ_PATTERN =
  /_(GET|LIST|FETCH|SEARCH|FIND|RETRIEVE|READ|LOOKUP|QUERY|DOWNLOAD|EXPORT|HISTORY|CHECK|COUNT|DESCRIBE|VIEW)(_|$)/;
const WRITE_PATTERN =
  /(SEND|CREATE|UPDATE|DELETE|REMOVE|POST|REPLY|ADD|MOVE|PATCH|SET_|UPLOAD|INVITE|ARCHIVE|MARK|TRASH|FORWARD|INSERT|MODIFY|WRITE|EXECUTE|RUN_|PUBLISH|SUBSCRIBE|BOOK|PAY|PURCHASE|TRANSFER|SCHEDULE|ACCEPT|DECLINE|CANCEL|SHARE|GRANT|REVOKE|EDIT|RENAME|COPY|IMPORT|SYNC_|TRIGGER|ENABLE|DISABLE|START|STOP|RESTART|KILL|CLEAR|RESET|PURGE|JOIN|LEAVE|KICK|BAN|ASSIGN|CLOSE|OPEN_|MERGE|APPROVE|REJECT|SUBMIT|ORDER|CHECKOUT|WITHDRAW|DEPOSIT|REFUND|CHARGE)/;

// Allowed: the explicit list, or any slug that looks like a read and not
// like a write. Everything else, including anything unrecognised, is denied.
export function isAssistantAllowedSlug(slug: string): boolean {
  const upper = slug.trim().toUpperCase();
  if (upper.length === 0) return false;
  if (EXPLICIT_ALLOW.has(upper)) return true;
  if (WRITE_PATTERN.test(upper)) return false;
  return READ_PATTERN.test(upper);
}

// Meta-tools the thread never gets: connections are managed from Toolkits,
// and the sandbox / shell are open-ended execution paths.
const BLOCKED_META_SUFFIXES = [
  "MANAGE_CONNECTIONS",
  "WAIT_FOR_CONNECTIONS",
  "REMOTE_WORKBENCH",
  "REMOTE_BASH_TOOL",
];
const EXECUTE_SUFFIX = "MULTI_EXECUTE_TOOL";
const SEARCH_SUFFIX = "SEARCH_TOOLS";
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

export interface AssistantPolicyVerdict {
  allowed: boolean;
  blocked: string[];
}

export function checkExecuteInput(input: object): AssistantPolicyVerdict {
  const slugs = collectToolSlugs(input);
  if (slugs.length === 0)
    return { allowed: false, blocked: ["(no tool slug found)"] };
  const blocked = slugs.filter((slug) => !isAssistantAllowedSlug(slug));
  return { allowed: blocked.length === 0, blocked };
}

export const ASSISTANT_POLICY_MESSAGE =
  "Blocked by the Assistant's policy: this thread may only read connected apps and create Gmail drafts. Tell the user what you wanted to do and that it must be done from the main chat or by them.";

// Applies the policy to a Composio ToolSet: drops the blocked meta-tools,
// wraps the execute meta-tool so every batch is checked slug by slug, and
// keeps only allowed slugs if the session ever exposes tools directly.
export function guardAssistantTools(tools: ToolSet): ToolSet {
  const guarded: ToolSet = {};
  for (const [name, tool] of Object.entries(tools)) {
    const upper = name.toUpperCase();
    if (BLOCKED_META_SUFFIXES.some((suffix) => upper.endsWith(suffix)))
      continue;
    if (upper.endsWith(EXECUTE_SUFFIX)) {
      const execute = tool.execute;
      if (!execute) continue;
      guarded[name] = {
        ...tool,
        execute: async (input: object, options) => {
          const verdict = checkExecuteInput(input);
          if (!verdict.allowed) {
            return {
              successful: false,
              blocked: verdict.blocked,
              error: ASSISTANT_POLICY_MESSAGE,
            };
          }
          return (await execute(input, options)) as object;
        },
      };
      continue;
    }
    if (upper.endsWith(SEARCH_SUFFIX)) {
      guarded[name] = tool;
      continue;
    }
    if (isAssistantAllowedSlug(name)) guarded[name] = tool;
  }
  return guarded;
}

// Provider-side restriction for the Tool Router session. Defense in depth:
// the guard above is the enforced boundary.
export function assistantSessionConfig() {
  return {
    manageConnections: false as const,
    tags: { enable: ["readOnlyHint" as const] },
    tools: {
      gmail: { enable: ASSISTANT_GMAIL_TOOLS },
      googlecalendar: { enable: ASSISTANT_CALENDAR_TOOLS },
    },
    workbench: { enableProxyExecution: false },
  };
}
