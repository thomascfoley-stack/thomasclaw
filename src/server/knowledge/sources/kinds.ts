import { z } from "zod";

// Source kinds the ingestion pipeline knows how to read. One kind = one
// adapter = one fixed allow-list of Composio read slugs. Adding a kind means
// adding an adapter under ./adapters and listing it here.
export const sourceKind = z.enum([
  "gmail_mail",
  "googlecalendar_events",
  "slack_channel_history",
  "fireflies_transcripts",
  "hubspot_contacts",
  "hubspot_companies",
  "hubspot_deals",
  "hubspot_notes",
]);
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
  // What an employee's "Share with the company brain" copies in, shown in the
  // confirm verbatim. Null: never offered (personal mail and calendar stay
  // private to their owner).
  companyShare: string | null;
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
    companyShare: null,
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
    companyShare: null,
  },
  slack_channel_history: {
    kind: "slack_channel_history",
    toolkitSlug: "slack",
    label: "Slack channel history",
    description:
      "Messages in the channels you pick, or every conversation including direct and group messages, one document per thread (root plus replies), with authors resolved to name and email where the workspace allows.",
    bounds: [
      "Either the channels chosen when enabling, or all conversations: every channel, private channel, group DM and DM the connection can read.",
      "A source that includes direct messages stays private and can't be shared with the company brain.",
      "Thread replies are read with their root; replies to threads older than a day are only picked up when the root is re-read.",
      "Deleted messages are not detected; edits within the last day are.",
      "Files are named, never downloaded.",
    ],
    triggerSlugs: ["SLACK_RECEIVE_MESSAGE"],
    syncEveryMin: 60,
    companyShare:
      "Each thread from the channels this source reads: every message and reply with its author's name and email, links to Slack, and the names of any files.",
  },
  fireflies_transcripts: {
    kind: "fireflies_transcripts",
    toolkitSlug: "fireflies",
    label: "Fireflies meeting transcripts",
    description:
      "Every meeting Fireflies transcribed, one document per meeting: participants, summary, action items and the transcript text.",
    bounds: [
      "Meetings are listed by date; a transcript still processing is picked up on a later sync.",
      "Long transcripts are cut at the record size limit after the summary.",
      "Deleted meetings are not detected.",
    ],
    triggerSlugs: ["FIREFLIES_TRANSCRIPTION_COMPLETE"],
    syncEveryMin: 60,
    companyShare:
      "Each meeting: its title, date, duration, organizer and participants with their emails, the Fireflies link, the summary, action items, keywords and the full transcript.",
  },
  hubspot_contacts: {
    kind: "hubspot_contacts",
    toolkitSlug: "hubspot",
    label: "HubSpot contacts",
    description:
      "Contacts by last-modified date, named email-first with their company's domain.",
    bounds: [
      "Standard properties only (name, email, company, title, lifecycle, owner).",
      "Archived contacts are removed when they show up archived in a search.",
      "Owners appear as HubSpot owner ids.",
    ],
    triggerSlugs: ["HUBSPOT_CONTACT_CREATED_TRIGGER"],
    syncEveryMin: 1440,
    companyShare:
      "Each contact: name, email, phone, location, company, title, lifecycle stage, lead status and HubSpot owner id.",
  },
  hubspot_companies: {
    kind: "hubspot_companies",
    toolkitSlug: "hubspot",
    label: "HubSpot companies",
    description: "Companies by last-modified date, named by domain.",
    bounds: [
      "Standard properties only (name, domain, industry, size, lifecycle, owner, description).",
      "Archived companies are removed when they show up archived in a search.",
    ],
    triggerSlugs: [],
    syncEveryMin: 1440,
    companyShare:
      "Each company: name, domain, industry, location, size, revenue, lifecycle stage, owner and description.",
  },
  hubspot_deals: {
    kind: "hubspot_deals",
    toolkitSlug: "hubspot",
    label: "HubSpot deals",
    description:
      "Deals by last-modified date with stage, pipeline, amount and close date.",
    bounds: [
      "The search API returns no associations, so a deal document does not name its contacts or company.",
      "Stage and pipeline appear as HubSpot ids unless the portal uses readable ids.",
    ],
    triggerSlugs: ["HUBSPOT_DEAL_STAGE_UPDATED_TRIGGER"],
    syncEveryMin: 1440,
    companyShare:
      "Each deal: name, stage, pipeline, amount, type, close date, owner and description.",
  },
  hubspot_notes: {
    kind: "hubspot_notes",
    toolkitSlug: "hubspot",
    label: "HubSpot notes and logged activity",
    description:
      "Notes, logged calls, meetings and emails by last-modified date, naming their associated contacts email-first and companies by domain.",
    bounds: [
      "Read from HubSpot's recently-modified engagements feed; tasks are skipped.",
      "Associated contacts and companies are looked up per sync so names and domains match the other sources.",
      "Deleted engagements are not detected.",
    ],
    triggerSlugs: [],
    syncEveryMin: 1440,
    companyShare:
      "Each note, logged call, meeting and email: its subject and body, date and outcome, and the contacts, companies and deals it names.",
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
