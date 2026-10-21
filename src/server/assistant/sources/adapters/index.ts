import type { SourceKind } from "../kinds";
import { gmailAdapter } from "./gmail";
import { googleCalendarAdapter } from "./googlecalendar";
import type { SourceAdapter } from "./types";

const adapters: Record<SourceKind, SourceAdapter> = {
  gmail_mail: gmailAdapter,
  googlecalendar_events: googleCalendarAdapter,
};

export function adapterFor(kind: SourceKind): SourceAdapter {
  return adapters[kind];
}
