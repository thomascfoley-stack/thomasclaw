import moment from "moment-timezone";
import { z } from "zod";
import { SourceReadError } from "../composio-reader";
import {
  formatPeople,
  normalizeEmail,
  peopleTag,
  type Person,
} from "~/server/knowledge/people";
import { boundText } from "../ids";
import { backfillSinceMs } from "../sources.schema";
import type { SourceAdapter, SourceItem, SourcePage } from "./types";

// One document per meeting: header, participants email-first, summary and
// action items, then the transcript bounded by boundText. Listed per page
// with summaries, then one detail read and one participants read per meeting.
const PAGE_SIZE = 10;
// A pass re-reads this much before its own start: a transcript finishes
// processing after its meeting date.
const OVERLAP_MS = 24 * 60 * 60 * 1000;

export const firefliesReadSlugs = [
  "FIREFLIES_GET_TRANSCRIPTS",
  "FIREFLIES_GET_TRANSCRIPT_BY_ID",
  "FIREFLIES_GET_MEETING_PARTICIPANTS",
] as const;

const text = (max: number) => z.string().max(max).nullish();
const lines = z
  .union([z.string().max(100_000), z.array(z.string().max(10_000)).max(500)])
  .nullish();

const attendee = z.object({
  displayName: text(300),
  name: text(300),
  email: text(320),
});

const summary = z.object({
  overview: text(50_000),
  short_summary: text(50_000),
  shorthand_bullet: text(50_000),
  bullet_gist: text(50_000),
  action_items: lines,
  keywords: lines,
  outline: lines,
});

const sentence = z.object({
  speaker_name: text(300),
  text: text(20_000),
  start_time: z.number().nullish(),
});

const transcript = z.object({
  id: z.string().min(1).max(128),
  title: text(1000),
  date: z.union([z.number(), z.string().max(64)]).nullish(),
  dateString: text(64),
  duration: z.number().nullish(),
  organizer_email: text(320),
  host_email: text(320),
  participants: z.array(z.string().max(320).nullable()).max(500).nullish(),
  meeting_attendees: z.array(attendee.nullable()).max(500).nullish(),
  summary: summary.nullish(),
  sentences: z.array(sentence.nullable()).max(20_000).nullish(),
  transcript_url: text(2000),
  calendar_id: text(500),
});
type Transcript = z.infer<typeof transcript>;
type Listing = z.infer<typeof listing>;
type Participants = z.infer<typeof participantsShape>;

function dig(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

// Composio nests Fireflies' GraphQL answers at varying depths
// (data.outputs.data.transcript, data.transcripts, a bare array); take the
// first shape that fits.
function unwrapList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value as unknown[];
  for (const path of [
    ["transcripts"],
    ["data", "transcripts"],
    ["outputs", "data", "transcripts"],
    ["outputs", "transcripts"],
  ]) {
    const found = dig(value, path);
    if (Array.isArray(found)) return found as unknown[];
  }
  return [];
}

function unwrapOne(value: unknown, key: string): unknown {
  for (const path of [
    [key],
    ["data", key],
    ["outputs", "data", key],
    ["outputs", key],
  ]) {
    const found = dig(value, path);
    if (typeof found === "object" && found !== null) return found;
  }
  return value;
}

// The reader's schemas take an object in; a bare array is one too.
const envelope = z.custom<object>(
  (value) => typeof value === "object" && value !== null,
);

const listing = envelope
  .transform(unwrapList)
  .pipe(z.array(transcript.nullable().catch(null)).max(100));
const detail = envelope
  .transform((value) => unwrapOne(value, "transcript"))
  .pipe(transcript);

const participantsShape = envelope
  .transform((value) => {
    for (const path of [
      ["participants"],
      ["attendees"],
      ["meeting_attendees"],
      ["data", "participants"],
      ["data", "meeting_attendees"],
      ["outputs", "data", "participants"],
      ["outputs", "data", "meeting_attendees"],
      ["outputs", "data", "transcript", "meeting_attendees"],
    ]) {
      const found = dig(value, path);
      if (Array.isArray(found)) return found as unknown[];
    }
    return [] as unknown[];
  })
  .pipe(
    z
      .array(
        z
          .union([z.string().max(320), attendee])
          .nullable()
          .catch(null),
      )
      .max(500),
  );

export const firefliesCheckpoint = z.object({
  v: z.literal(1),
  // Epoch millis the next pass starts from (null = backfill window).
  since: z.number().int().nullable(),
  pass: z
    .object({
      since: z.number().int(),
      startedAt: z.number().int(),
      skip: z.number().int().nonnegative(),
    })
    .nullable(),
});
export type FirefliesCheckpoint = z.infer<typeof firefliesCheckpoint>;

const initialCheckpoint: FirefliesCheckpoint = {
  v: 1,
  since: null,
  pass: null,
};

function parseDate(value: Transcript): Date | null {
  if (typeof value.date === "number" && Number.isFinite(value.date)) {
    const millis = value.date > 1e12 ? value.date : value.date * 1000;
    return new Date(millis);
  }
  for (const raw of [value.date, value.dateString]) {
    if (typeof raw !== "string" || !raw) continue;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0)
      return new Date(numeric > 1e12 ? numeric : numeric * 1000);
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

function toLines(value: z.infer<typeof lines>): string[] {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : value.split(/\r?\n/);
  return raw.map((line) => line.trim()).filter((line) => line.length > 0);
}

function personFrom(
  value: z.infer<typeof attendee> | string | null | undefined,
): Person | null {
  if (!value) return null;
  if (typeof value === "string") {
    const email = normalizeEmail(value);
    return email ? { name: null, email } : null;
  }
  const email = value.email ? normalizeEmail(value.email) : null;
  if (!email) return null;
  const name = (value.displayName ?? value.name ?? "").trim();
  return { name: name && name !== email ? name : null, email };
}

export function collectParticipants(
  value: Transcript,
  extra: ReadonlyArray<z.infer<typeof attendee> | string | null>,
): { organizer: Person | null; people: Person[] } {
  const byEmail = new Map<string, Person>();
  const add = (person: Person | null) => {
    if (!person) return;
    const existing = byEmail.get(person.email);
    if (!existing) byEmail.set(person.email, person);
    else if (!existing.name && person.name) existing.name = person.name;
  };
  for (const entry of value.meeting_attendees ?? []) add(personFrom(entry));
  for (const entry of extra) add(personFrom(entry));
  for (const entry of value.participants ?? []) add(personFrom(entry));
  const organizerEmail = normalizeEmail(
    value.organizer_email ?? value.host_email ?? "",
  );
  const organizer = organizerEmail
    ? (byEmail.get(organizerEmail) ?? { name: null, email: organizerEmail })
    : null;
  if (organizer) add(organizer);
  return { organizer, people: [...byEmail.values()] };
}

function safeUrl(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    const parsed = new URL(link);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password)
      return parsed.href;
  } catch {
    return null;
  }
  return null;
}

export function normalizeFirefliesMeeting(
  value: Transcript,
  participants: ReadonlyArray<z.infer<typeof attendee> | string | null>,
  timezone: string,
): SourceItem {
  const date = parseDate(value);
  const title = (value.title ?? "").trim() || "(untitled meeting)";
  const { organizer, people } = collectParticipants(value, participants);
  const when = date
    ? moment(date).tz(timezone).format("YYYY-MM-DD HH:mm z")
    : "unknown";
  const duration =
    typeof value.duration === "number" && value.duration > 0
      ? `${Math.round(value.duration)} min`
      : null;
  const header = [
    `Meeting: ${title}`,
    `Date: ${when}`,
    duration ? `Duration: ${duration}` : null,
    organizer ? `Organizer: ${formatPeople([organizer])}` : null,
    people.length > 0 ? `Participants: ${formatPeople(people)}` : null,
    value.transcript_url ? `Link: ${value.transcript_url}` : null,
  ].filter((line): line is string => line !== null);

  const sections: string[] = [header.join("\n")];
  const overview = (
    value.summary?.overview ??
    value.summary?.short_summary ??
    value.summary?.shorthand_bullet ??
    value.summary?.bullet_gist ??
    ""
  ).trim();
  if (overview) sections.push(`Summary:\n${overview}`);
  const actions = toLines(value.summary?.action_items);
  if (actions.length > 0)
    sections.push(
      `Action items:\n${actions.map((line) => (line.startsWith("-") ? line : `- ${line}`)).join("\n")}`,
    );
  const keywords = toLines(value.summary?.keywords);
  if (keywords.length > 0) sections.push(`Keywords: ${keywords.join(", ")}`);
  const spoken = (value.sentences ?? [])
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map((s) => {
      const line = (s.text ?? "").trim();
      if (!line) return null;
      const speaker = (s.speaker_name ?? "").trim();
      return speaker ? `${speaker}: ${line}` : line;
    })
    .filter((line): line is string => line !== null);
  if (spoken.length > 0) sections.push(`Transcript:\n${spoken.join("\n")}`);

  const day = date ? moment(date).tz(timezone).format("YYYY-MM-DD") : "unknown";
  return {
    externalId: value.id,
    version: `${date?.toISOString() ?? ""}|${value.duration ?? ""}|${spoken.length}`,
    title,
    text: boundText(sections.join("\n\n")),
    url: safeUrl(value.transcript_url),
    occurredAt: date,
    metadata: {
      meeting: value.id.slice(0, 128),
      day,
      ...(organizer ? { organizer: organizer.email.slice(0, 200) } : {}),
      ...peopleTag(people.map((p) => p.email)),
    },
  };
}

export const firefliesAdapter: SourceAdapter = {
  kind: "fireflies_transcripts",
  toolkitSlug: "fireflies",
  readSlugs: firefliesReadSlugs,
  async fetchPage(input): Promise<SourcePage> {
    const parsed = firefliesCheckpoint.safeParse(input.checkpoint);
    let checkpoint: FirefliesCheckpoint = parsed.success
      ? parsed.data
      : initialCheckpoint;
    const notices: string[] = [];

    if (!checkpoint.pass) {
      const since =
        checkpoint.since ??
        backfillSinceMs(input.now.getTime(), input.backfillDays);
      checkpoint = {
        ...checkpoint,
        pass: { since, startedAt: input.now.getTime(), skip: 0 },
      };
    }
    const pass = checkpoint.pass!;

    const listed = await input.reader.execute<Listing>(
      "FIREFLIES_GET_TRANSCRIPTS",
      {
        from_date: new Date(pass.since).toISOString(),
        to_date: new Date(pass.startedAt).toISOString(),
        limit: PAGE_SIZE,
        skip: pass.skip,
        include_summary: true,
        include_meeting_attendees: true,
      },
      listing,
    );

    const items: SourceItem[] = [];
    let skipped = 0;
    for (const summaryOnly of listed) {
      if (!summaryOnly) {
        skipped += 1;
        continue;
      }
      let full: Transcript = summaryOnly;
      try {
        const fetched = await input.reader.execute<Transcript>(
          "FIREFLIES_GET_TRANSCRIPT_BY_ID",
          { id: summaryOnly.id },
          detail,
        );
        full = {
          ...summaryOnly,
          ...fetched,
          summary: fetched.summary ?? summaryOnly.summary,
          meeting_attendees:
            fetched.meeting_attendees ?? summaryOnly.meeting_attendees,
        };
      } catch (error) {
        if (!(error instanceof SourceReadError) || error.code !== "rejected")
          throw error;
        notices.push(
          `Transcript ${summaryOnly.id} could not be read in full; its summary was indexed.`,
        );
      }
      let participants: Participants = [];
      try {
        participants = await input.reader.execute<Participants>(
          "FIREFLIES_GET_MEETING_PARTICIPANTS",
          { transcript_id: summaryOnly.id },
          participantsShape,
        );
      } catch (error) {
        if (!(error instanceof SourceReadError) || error.code !== "rejected")
          throw error;
      }
      items.push(normalizeFirefliesMeeting(full, participants, input.timezone));
    }
    if (skipped > 0)
      notices.push(
        `${skipped} transcript(s) had an unsupported shape and were skipped.`,
      );

    if (listed.length >= PAGE_SIZE) {
      return {
        items,
        deletedExternalIds: [],
        checkpoint: {
          ...checkpoint,
          pass: { ...pass, skip: pass.skip + listed.length },
        },
        hasMore: true,
        passCompleted: false,
        notices,
      };
    }
    return {
      items,
      deletedExternalIds: [],
      checkpoint: { v: 1, since: pass.startedAt - OVERLAP_MS, pass: null },
      hasMore: false,
      passCompleted: true,
      notices,
    };
  },
};
