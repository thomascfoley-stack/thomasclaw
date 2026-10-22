// People anchors for everything that goes into HydraDB (docs/
// knowledge-sync-plan.md 2.3). HydraDB extracts the entity graph; our job is
// to name the same person the same way in a calendar invite, an email, a
// chat turn and a CRM row, so one person becomes one node:
//   - email first, display name second: "Sam Author <sam@acme.example>";
//   - emails normalised (lower-case, trimmed, "+tag" dropped);
//   - a short `people` metadata tag (comma-joined emails) for exact filters.
// Pure: no DB, no env, safe in adapters, renderers and tests.

export interface Person {
  name: string | null;
  email: string;
}

const EMAIL_RE = /[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// HydraDB caps additional_metadata at 1 KiB per item, shared with the other
// tags; keep the people tag well inside that.
const PEOPLE_TAG_MAX_CHARS = 400;
const PEOPLE_TAG_MAX_COUNT = 12;

export function normalizeEmail(raw: string): string | null {
  const trimmed = raw.trim().replace(/^<|>$/g, "").toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const local = trimmed.slice(0, at).replace(/\+.*$/, "");
  const domain = trimmed.slice(at + 1);
  if (!local || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null;
  return `${local}@${domain}`;
}

// "Ann Example <ann@example.com>, bob@example.com; "Lee, Sam" <sam@x.io>"
export function parseAddressList(header: string | null | undefined): Person[] {
  if (!header) return [];
  const out: Person[] = [];
  const seen = new Set<string>();
  // Split on commas and semicolons that are outside quotes and angle brackets.
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const ch of header) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "<") angle += 1;
    else if (!quoted && ch === ">") angle = Math.max(0, angle - 1);
    if ((ch === "," || ch === ";") && !quoted && angle === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  parts.push(current);

  for (const part of parts) {
    const text = part.trim();
    if (!text) continue;
    const angleMatch = /^(.*?)<([^>]+)>\s*$/.exec(text);
    const rawEmail = angleMatch ? angleMatch[2]! : text;
    const email = normalizeEmail(rawEmail);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const rawName = angleMatch ? angleMatch[1]! : "";
    const name = rawName.trim().replace(/^"|"$/g, "").trim();
    out.push({ name: name && name !== email ? name : null, email });
  }
  return out;
}

export function formatPerson(p: Person, options: { self?: boolean } = {}): string {
  const base = p.name ? `${p.name} <${p.email}>` : p.email;
  return options.self ? `${base} (me)` : base;
}

export function formatPeople(
  people: readonly Person[],
  selfEmails: ReadonlySet<string> = new Set(),
): string {
  return people
    .map((p) => formatPerson(p, { self: selfEmails.has(p.email) }))
    .join(", ");
}

// Every email address mentioned in free text, normalised and de-duplicated,
// in order of first appearance.
export function extractEmails(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(EMAIL_RE)) {
    const email = normalizeEmail(match[0]);
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

// The `people` metadata tag: comma-joined emails, bounded. Returns undefined
// when there is nobody to tag so callers can spread it into metadata.
export function peopleTag(
  emails: readonly string[],
): { people: string } | Record<string, never> {
  const unique = [...new Set(emails)].slice(0, PEOPLE_TAG_MAX_COUNT);
  let joined = "";
  for (const email of unique) {
    const next = joined ? `${joined},${email}` : email;
    if (next.length > PEOPLE_TAG_MAX_CHARS) break;
    joined = next;
  }
  return joined ? { people: joined } : {};
}

export function selfEmailSet(
  emails: ReadonlyArray<string | null | undefined>,
): Set<string> {
  const out = new Set<string>();
  for (const raw of emails) {
    const email = raw ? normalizeEmail(raw) : null;
    if (email) out.add(email);
  }
  return out;
}
