import type {
  HydraAppFields,
  HydraAppItem,
  HydraAppKind,
} from "~/server/clients/hydradb";
import { kindInfo, type SourceKind } from "./kinds";

// How each source kind is filed in HydraDB's app sources: the class that
// picks the parser for `fields`. CRM rows have no class of their own, so
// they are `custom`; a HubSpot note is a comment on a record.
export const SOURCE_APP_KINDS: Record<SourceKind, HydraAppKind> = {
  gmail_mail: "email",
  googlecalendar_events: "meeting",
  slack_channel_history: "message",
  fireflies_transcripts: "meeting",
  hubspot_contacts: "custom",
  hubspot_companies: "custom",
  hubspot_deals: "custom",
  hubspot_notes: "comment",
};

function appFields(
  kind: SourceKind,
  item: { title: string; text: string; url?: string; timestamp: string },
): HydraAppFields {
  const url = item.url ? { url: item.url } : {};
  const appKind = SOURCE_APP_KINDS[kind];
  switch (appKind) {
    case "email":
      return {
        kind: appKind,
        subject: item.title,
        body: item.text,
        created_at: item.timestamp,
        ...url,
      };
    case "meeting":
      return {
        kind: appKind,
        title: item.title,
        body: item.text,
        started_at: item.timestamp,
        ...url,
      };
    case "message":
    case "comment":
      return {
        kind: appKind,
        body: item.text,
        created_at: item.timestamp,
        ...url,
      };
    case "custom":
      return {
        kind: appKind,
        body: item.text,
        data: {
          record: kind,
          title: item.title,
          ...(item.url ? { url: item.url } : {}),
        },
      };
  }
}

// One record a connector read, as a HydraDB app source. The adapters render
// each record to text that names people email-first, so that text is the
// body; the provider is the toolkit and `externalId` the id the record is
// known by there.
export function sourceAppItem(params: {
  id: string;
  kind: SourceKind;
  externalId: string;
  title: string;
  text: string;
  url?: string | null;
  timestamp: string;
  additionalMetadata?: Record<string, string>;
}): HydraAppItem {
  const url = params.url ?? undefined;
  return {
    id: params.id,
    provider: kindInfo(params.kind).toolkitSlug,
    externalId: params.externalId,
    title: params.title,
    ...(url ? { url } : {}),
    timestamp: params.timestamp,
    fields: appFields(params.kind, {
      title: params.title,
      text: params.text,
      url,
      timestamp: params.timestamp,
    }),
    ...(params.additionalMetadata
      ? { additionalMetadata: params.additionalMetadata }
      : {}),
  };
}
