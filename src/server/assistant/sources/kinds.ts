import { z } from "zod";

// Source kinds the ingestion pipeline knows how to read. One kind = one
// adapter = one fixed allow-list of Composio read slugs. Adding a kind means
// adding an adapter under ./adapters and listing it here.
export const sourceKind = z.enum(["gmail_mail", "googlecalendar_events"]);
export type SourceKind = z.infer<typeof sourceKind>;

export interface SourceKindInfo {
  kind: SourceKind;
  toolkitSlug: string;
  label: string;
  description: string;
  // What the adapter can and cannot do, shown in the UI verbatim.
  bounds: string[];
  // Composio trigger types that could wake this source early. Informational
  // until a webhook secret is configured; polling is the baseline.
  triggerSlugs: string[];
  // How often a sweep re-syncs this kind. The daily Vercel cron syncs every
  // kind; the hourly worker sweep (and any other caller) only takes kinds
  // whose last sync is older than this.
  syncEveryMin: number;
}

export const SOURCE_KINDS: Record<SourceKind, SourceKindInfo> = {
  gmail_mail: {
    kind: "gmail_mail",
    toolkitSlug: "gmail",
    label: "Gmail mail",
    description:
      "Messages in the mailbox (inbox, sent and archived), read incrementally by date with label and sender exclusions.",
    bounds: [
      "Reads message text and headers; attachments are never downloaded.",
      "Spam, trash and drafts are always excluded.",
      "Deletions are picked up from Gmail's history feed on the next sync.",
    ],
    triggerSlugs: ["GMAIL_NEW_GMAIL_MESSAGE", "GMAIL_EMAIL_SENT_TRIGGER"],
    syncEveryMin: 60,
  },
  googlecalendar_events: {
    kind: "googlecalendar_events",
    toolkitSlug: "googlecalendar",
    label: "Google Calendar events",
    description:
      "Events on the primary calendar, from the backfill window to 90 days ahead, kept current with Google's incremental sync token.",
    bounds: [
      "Primary calendar only; recurring events are expanded into instances.",
      "Cancelled events are removed on the next sync.",
      "Attendee emails and descriptions are indexed as untrusted text.",
    ],
    triggerSlugs: [
      "GOOGLECALENDAR_GOOGLE_CALENDAR_EVENT_SYNC_TRIGGER",
      "GOOGLECALENDAR_EVENT_CANCELED_DELETED_TRIGGER",
    ],
    syncEveryMin: 60,
  },
};

export function kindsForToolkit(toolkitSlug: string): SourceKindInfo[] {
  const slug = toolkitSlug.trim().toLowerCase();
  return Object.values(SOURCE_KINDS).filter((k) => k.toolkitSlug === slug);
}

export function kindInfo(kind: SourceKind): SourceKindInfo {
  return SOURCE_KINDS[kind];
}

// Toolkits the owner asked about that have no adapter yet. The inventory
// still reads the live catalog for them; these notes add what the catalog
// alone doesn't say.
export const TOOLKIT_NOTES: Record<string, string> = {
  slack:
    "Conversation history can be read per channel with a cursor; an adapter would need a channel allow-list. Not built yet.",
  googledrive:
    "Files can be listed by modified time and exported as text; a Drive changes feed exists. Not built yet.",
  googledocs:
    "Documents can be read by id; no change feed of its own. Not built yet.",
  linkedin:
    "Composio's LinkedIn toolkit exposes profile and post actions; message history is not an available read in the catalog this pilot inspected.",
  whatsapp:
    "The toolkit targets the WhatsApp Business API for sending; reading personal chat history is not available through it.",
  amplemarket: "Catalog read actions are listed below; no adapter yet.",
  monaco: "Catalog read actions are listed below; no adapter yet.",
};
