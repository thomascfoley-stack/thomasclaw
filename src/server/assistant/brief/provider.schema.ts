import { z } from "zod";

export const gmailId = z.string().regex(/^[a-f0-9]{1,32}$/i);
const header = z.object({
  name: z.string().max(200),
  value: z.string().max(4000),
});

export const gmailProfile = z.object({
  emailAddress: z
    .string()
    .trim()
    .email()
    .transform((value) => value.toLowerCase()),
});

export const gmailListing = z.object({
  messages: z
    .array(
      z
        .object({ id: gmailId.optional(), messageId: gmailId.optional() })
        .refine((item) => !!(item.id ?? item.messageId)),
    )
    .max(25)
    .nullish(),
  nextPageToken: z.string().nullish(),
});

export const gmailMetadata = z.object({
  id: gmailId.optional(),
  messageId: gmailId.optional(),
  labelIds: z.array(z.string().max(100)).max(100),
  snippet: z.string().max(20000).optional(),
  payload: z.object({ headers: z.array(header).max(200) }),
});

export const eventTime = z.union([
  z.object({ dateTime: z.string().datetime({ offset: true }) }),
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
]);

export const calendarEvent = z.object({
  id: z.string().min(1).max(1024),
  status: z.string().optional(),
  summary: z.string().max(10000).nullish(),
  start: eventTime,
  end: eventTime,
  htmlLink: z.string().max(4000).nullish(),
  attendees: z
    .array(
      z.object({
        self: z.boolean().optional(),
        responseStatus: z.string().optional(),
      }),
    )
    .max(2000)
    .optional(),
});

export const calendarListing = z.object({
  items: z.array(calendarEvent.nullable().catch(null)).max(25).optional(),
  nextPageToken: z.string().nullish(),
});

export function providerEnvelope<T>(
  schema: z.ZodType<T, z.ZodTypeDef, object>,
) {
  return z.preprocess((value) => {
    if (typeof value !== "object" || value === null) return value;
    if ("response_data" in value) return value.response_data;
    if ("data" in value) return value.data;
    return value;
  }, schema);
}
