import { z } from "zod";
import { eventTime, gmailId } from "../brief/provider.schema";

const sourceStatus = z.enum(["ready", "partial", "unavailable"]);

// A link from a prep point back to the exact event or message it came from.
// Built on the server from source ids the model cited; the model never
// produces a URL.
export const prepSourceRefSchema = z.object({
  kind: z.enum(["event", "message"]),
  id: z.string(),
  label: z.string(),
  url: z.string().url().nullable(),
  tainted: z.literal(true),
});
export type PrepSourceRef = z.infer<typeof prepSourceRefSchema>;

export const assistantMeetingPrepSchema = z.object({
  generatedAt: z.string().datetime(),
  timezone: z.string(),
  windowStart: z.string().datetime(),
  windowEnd: z.string().datetime(),
  model: z.string(),
  consentGrantedAt: z.string().datetime(),
  events: z.object({
    status: sourceStatus,
    notice: z.string().nullable(),
    count: z.number().int().nonnegative(),
  }),
  mail: z.object({
    status: sourceStatus,
    notice: z.string().nullable(),
    count: z.number().int().nonnegative(),
  }),
  // Whether any source text went to the model this run (none when there was
  // nothing to prepare).
  modelCalled: z.boolean(),
  items: z.array(
    z.object({
      event: z.object({
        id: z.string(),
        title: z.string(),
        start: z.string(),
        end: z.string(),
        allDay: z.boolean(),
        url: z.string().url().nullable(),
      }),
      sources: z.array(prepSourceRefSchema),
      summary: z.string(),
      points: z.array(
        z.object({
          text: z.string(),
          sources: z.array(prepSourceRefSchema).min(1),
        }),
      ),
      tainted: z.literal(true),
    }),
  ),
  // Model points that cited no known source, dropped rather than shown.
  dropped: z.number().int().nonnegative(),
  tainted: z.literal(true),
});
export type AssistantMeetingPrep = z.infer<typeof assistantMeetingPrepSchema>;

export const prepConsentSchema = z.object({
  currentModel: z.string(),
  granted: z
    .object({ at: z.string().datetime(), model: z.string() })
    .nullable(),
  // Consent is bound to a model id: a change in Settings re-asks.
  active: z.boolean(),
});
export type PrepConsent = z.infer<typeof prepConsentSchema>;

export const grantPrepConsentInput = z.object({
  model: z.string().trim().min(1).max(200),
  agree: z.literal(true),
});
export type GrantPrepConsentInput = z.infer<typeof grantPrepConsentInput>;

// --- Provider shapes (Google Calendar / Gmail through Composio) ------------

const person = z.object({
  email: z.string().max(320).optional(),
  displayName: z.string().max(500).optional(),
  self: z.boolean().optional(),
  responseStatus: z.string().optional(),
  organizer: z.boolean().optional(),
  optional: z.boolean().optional(),
});

export const prepCalendarEvent = z.object({
  id: z.string().min(1).max(1024),
  status: z.string().optional(),
  summary: z.string().max(10000).nullish(),
  description: z.string().max(100000).nullish(),
  location: z.string().max(4000).nullish(),
  start: eventTime,
  end: eventTime,
  htmlLink: z.string().max(4000).nullish(),
  organizer: person.optional(),
  attendees: z.array(person).max(2000).optional(),
});

export const prepCalendarListing = z.object({
  items: z.array(prepCalendarEvent.nullable().catch(null)).max(25).optional(),
  nextPageToken: z.string().nullish(),
});

const header = z.object({
  name: z.string().max(200),
  value: z.string().max(4000),
});

type GmailPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
};
const gmailPart: z.ZodType<GmailPart> = z.lazy(() =>
  z.object({
    mimeType: z.string().max(200).optional(),
    body: z.object({ data: z.string().max(4_000_000).optional() }).optional(),
    parts: z.array(gmailPart).max(50).optional(),
  }),
);

// A message in Gmail's `full` format: headers plus MIME parts whose text
// bodies are base64url. Composio's processed `messageText` is accepted when
// present. Either way, only a bounded excerpt leaves this module.
export const gmailFullMessage = z.object({
  id: gmailId.optional(),
  messageId: gmailId.optional(),
  threadId: z.string().max(200).optional(),
  labelIds: z.array(z.string().max(100)).max(100).default([]),
  snippet: z.string().max(20000).optional(),
  internalDate: z.string().max(40).optional(),
  messageText: z.string().max(4_000_000).optional(),
  payload: z
    .object({
      mimeType: z.string().max(200).optional(),
      headers: z.array(header).max(200).default([]),
      body: z.object({ data: z.string().max(4_000_000).optional() }).optional(),
      parts: z.array(gmailPart).max(50).optional(),
    })
    .optional(),
});
export type GmailFullMessage = z.infer<typeof gmailFullMessage>;

// What the model is asked to return. Ids are validated against the sources
// it was shown before anything is displayed.
export const prepModelOutput = z.object({
  events: z
    .array(
      z.object({
        eventId: z.string().max(1024),
        summary: z.string().max(1000).default(""),
        points: z
          .array(
            z.object({
              text: z.string().trim().min(1).max(600),
              sources: z.array(z.string().max(1024)).max(8).default([]),
            }),
          )
          .max(8)
          .default([]),
      }),
    )
    .max(25)
    .default([]),
});
export type PrepModelOutput = z.infer<typeof prepModelOutput>;
