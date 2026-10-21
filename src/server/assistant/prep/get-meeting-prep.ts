import "server-only";
import { generateText } from "ai";
import { TRPCError } from "@trpc/server";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { getPrepConsent } from "./consent";
import { type AssistantMeetingPrep, type PrepSourceRef } from "./prep.schema";
import {
  buildPrepUserMessage,
  parsePrepOutput,
  PREP_SYSTEM_PROMPT,
} from "./prompt";
import { gatherPrepSources, type PrepSources } from "./sources";

const MODEL_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 3000;

// Bind the model's citations to the sources it was shown: an unknown id is
// dropped, a point with no known id is dropped and counted, and every link
// is built here from the source record, never from model text.
export function bindPrepOutput(
  sources: PrepSources,
  output: ReturnType<typeof parsePrepOutput>,
): { items: AssistantMeetingPrep["items"]; dropped: number } {
  let dropped = 0;
  const items: AssistantMeetingPrep["items"] = [];
  const byEvent = new Map(
    (output?.events ?? []).map((entry) => [entry.eventId, entry] as const),
  );
  for (const event of sources.events.items) {
    const refs = new Map<string, PrepSourceRef>();
    refs.set(event.id, {
      kind: "event",
      id: event.id,
      label: event.title || "Untitled meeting",
      url: event.url,
      tainted: true,
    });
    for (const message of sources.mail.items) {
      if (!message.eventIds.includes(event.id)) continue;
      refs.set(message.id, {
        kind: "message",
        id: message.id,
        label: message.subject || "No subject",
        url: message.url,
        tainted: true,
      });
    }
    const entry = byEvent.get(event.id);
    const points: AssistantMeetingPrep["items"][number]["points"] = [];
    for (const point of entry?.points ?? []) {
      const cited = [...new Set(point.sources)]
        .map((id) => refs.get(id))
        .filter((ref): ref is PrepSourceRef => ref !== undefined);
      if (cited.length === 0) {
        dropped += 1;
        continue;
      }
      points.push({ text: point.text, sources: cited });
    }
    items.push({
      event: {
        id: event.id,
        title: event.title,
        start: event.start,
        end: event.end,
        allDay: event.allDay,
        url: event.url,
      },
      sources: [...refs.values()],
      summary: entry?.summary.trim() ?? "",
      points,
      tainted: true,
    });
  }
  return { items, dropped };
}

export async function getMeetingPrep(
  userId: string,
): Promise<AssistantMeetingPrep> {
  const consent = await getPrepConsent(userId);
  if (!consent.active || !consent.granted) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Meeting prep needs your consent for the selected model before any source data is sent to it.",
    });
  }
  // The model is resolved before any source is read, so a Claude preset
  // without the user's key fails closed with nothing fetched.
  const model = await resolveAgentModel(
    consent.instanceId,
    consent.currentModel,
  );
  const sources = await gatherPrepSources(userId);
  const base = {
    generatedAt: sources.generatedAt,
    timezone: sources.timezone,
    windowStart: sources.windowStart,
    windowEnd: sources.windowEnd,
    model: consent.currentModel,
    consentGrantedAt: consent.granted.at,
    events: {
      status: sources.events.status,
      notice: sources.events.notice,
      count: sources.events.items.length,
    },
    mail: {
      status: sources.mail.status,
      notice: sources.mail.notice,
      count: sources.mail.items.length,
    },
    tainted: true as const,
  };
  if (sources.events.items.length === 0) {
    return { ...base, modelCalled: false, items: [], dropped: 0 };
  }

  let text: string;
  try {
    const response = await generateText({
      model,
      system: PREP_SYSTEM_PROMPT,
      messages: [{ role: "user", content: buildPrepUserMessage(sources) }],
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
    text = response.text;
  } catch {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "The model did not return a briefing. Nothing was saved; try again.",
    });
  }
  const output = parsePrepOutput(text);
  if (!output) {
    throw new TRPCError({
      code: "BAD_GATEWAY",
      message:
        "The model returned an unusable briefing. Nothing was saved; try again.",
    });
  }
  const { items, dropped } = bindPrepOutput(sources, output);
  return { ...base, modelCalled: true, items, dropped };
}
