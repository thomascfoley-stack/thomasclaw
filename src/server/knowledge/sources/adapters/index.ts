import type { SourceKind } from "../kinds";
import { firefliesAdapter } from "./fireflies";
import { gmailAdapter } from "./gmail";
import { googleCalendarAdapter } from "./googlecalendar";
import {
  hubspotCompaniesAdapter,
  hubspotContactsAdapter,
  hubspotDealsAdapter,
  hubspotNotesAdapter,
} from "./hubspot";
import { slackAdapter } from "./slack";
import type { SourceAdapter } from "./types";

const adapters: Record<SourceKind, SourceAdapter> = {
  gmail_mail: gmailAdapter,
  googlecalendar_events: googleCalendarAdapter,
  slack_channel_history: slackAdapter,
  fireflies_transcripts: firefliesAdapter,
  hubspot_contacts: hubspotContactsAdapter,
  hubspot_companies: hubspotCompaniesAdapter,
  hubspot_deals: hubspotDealsAdapter,
  hubspot_notes: hubspotNotesAdapter,
};

export function adapterFor(kind: SourceKind): SourceAdapter {
  return adapters[kind];
}
