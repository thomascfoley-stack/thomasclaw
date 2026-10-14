// Synthetic Apify items and seed rows for the Radar orchestration tests.
// Every name, slug, id and URL is invented (docs/competitor-radar.md 5:
// "Test fixtures are synthetic").
import { RADAR_COMPETITORS } from "../config";
import type { JsonValue } from "../types";
import { fakeDb, type FakeRow } from "./fake-db";

export type AuthorSpec =
  | {
      type: "person";
      id: string;
      slug: string;
      name: string;
      headline: string;
      website?: string;
    }
  | { type: "company"; slug: string; name: string };

export function pad(n: number, width = 4): string {
  return String(n).padStart(width, "0");
}

export function repUrl(n: number): string {
  return `https://www.linkedin.com/in/ACwAAExampleRepUrn${pad(n)}`;
}

export function personAuthor(n: number, headline: string): AuthorSpec {
  return {
    type: "person",
    id: `ACoAAExampleAuthor${pad(n)}`,
    slug: `author-example-${pad(n)}`,
    name: `Author Example${n}`,
    headline,
  };
}

export function companyAuthor(slug: string, name: string): AuthorSpec {
  return { type: "company", slug, name };
}

function authorJson(a: AuthorSpec): JsonValue {
  if (a.type === "company") {
    return {
      type: "company",
      name: a.name,
      universalName: a.slug,
      linkedinUrl: `https://www.linkedin.com/company/${a.slug}`,
      info: "1,234 followers",
    };
  }
  return {
    id: a.id,
    type: "profile",
    name: a.name,
    publicIdentifier: a.slug,
    linkedinUrl: `https://www.linkedin.com/in/${a.slug}`,
    info: a.headline,
    ...(a.website ? { website: a.website } : {}),
  };
}

function postJson(
  postId: string,
  author: AuthorSpec,
  postedAt: Date,
  content?: string,
): JsonValue {
  return {
    id: postId,
    linkedinUrl: `https://www.linkedin.com/posts/example-post-${postId}`,
    content: content ?? `Synthetic post ${postId} about retrieval at scale.`,
    author: authorJson(author),
    postedAt: { timestamp: postedAt.getTime(), date: postedAt.toISOString() },
  };
}

export function reactionItem(a: {
  id: string;
  profile: string;
  author: AuthorSpec;
  postId?: string;
  actedAt?: Date;
  action?: string;
  actorSlug?: string;
  postText?: string;
}): JsonValue {
  const actedAt = a.actedAt ?? new Date(Date.now() - 3_600_000);
  const postId = a.postId ?? `8100${a.id}`;
  return {
    id: a.id,
    action: a.action ?? "Rep Example likes this",
    linkedinUrl: `https://www.linkedin.com/feed/update/urn:li:activity:${a.id}`,
    createdAt: actedAt.toISOString(),
    createdAtTimestamp: actedAt.getTime(),
    postId,
    actor: a.actorSlug
      ? {
          id: `ACoAAActor${a.actorSlug.replace(/[^A-Za-z0-9]/g, "")}`,
          linkedinUrl: `https://www.linkedin.com/in/${a.actorSlug}?miniProfileUrn=x`,
        }
      : null,
    post: postJson(
      postId,
      a.author,
      new Date(actedAt.getTime() - 86_400_000),
      a.postText,
    ),
    query: { profile: a.profile },
  };
}

export function commentItem(a: {
  id: string;
  profile: string;
  author: AuthorSpec;
  postId?: string;
  actedAt?: Date;
  text?: string;
  postText?: string;
}): JsonValue {
  const actedAt = a.actedAt ?? new Date(Date.now() - 3_600_000);
  const postId = a.postId ?? `8200${a.id}`;
  return {
    id: a.id,
    linkedinUrl: `https://www.linkedin.com/feed/update/urn:li:activity:${postId}?commentUrn=${a.id}`,
    commentary: a.text ?? "Synthetic comment: great write-up.",
    createdAt: actedAt.toISOString(),
    createdAtTimestamp: actedAt.getTime(),
    postId,
    post: postJson(
      postId,
      a.author,
      new Date(actedAt.getTime() - 86_400_000),
      a.postText,
    ),
    query: { profile: a.profile },
  };
}

export function profileItem(a: {
  id: string;
  slug: string;
  originalQuery: string;
  title: string | null;
  companyName: string | null;
  companySlug?: string | null;
  companySearch?: boolean;
  location?: string;
  headline?: string;
}): JsonValue {
  const position =
    a.companyName === null
      ? []
      : [
          {
            position: a.title,
            companyName: a.companyName,
            companyLinkedinUrl: a.companySearch
              ? `https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(a.companyName)}`
              : `https://www.linkedin.com/company/${a.companySlug ?? "example-co"}`,
          },
        ];
  return {
    id: a.id,
    firstName: "Author",
    lastName: "Example",
    headline: a.headline ?? a.title ?? "",
    linkedinUrl: `https://www.linkedin.com/in/${a.slug}`,
    publicIdentifier: a.slug,
    location: { linkedinText: a.location ?? "San Francisco Bay Area" },
    currentPosition: position,
    experience: [],
    originalQuery: a.originalQuery,
  };
}

// ---- seed rows ----

export function seedCompetitors(): FakeRow[] {
  return RADAR_COMPETITORS.map((c) =>
    fakeDb.seed("radarCompetitor", {
      slug: c.slug,
      name: c.name,
      linkedinUrl: c.linkedinUrl,
      linkedinUniversalName: c.universalName,
      aliases: [...c.aliases],
    }),
  );
}

export function competitorId(slug: string): string {
  const row = fakeDb.tables.radarCompetitor.find((c) => c.slug === slug);
  if (!row || typeof row.id !== "string")
    throw new Error(`no competitor ${slug}`);
  return row.id;
}

export function seedRep(a: {
  n: number;
  competitorSlug: string;
  role?: string | null;
  isCeo?: boolean;
  pinned?: boolean;
  status?: string;
  baselineDone?: boolean;
}): FakeRow {
  const rep = fakeDb.seed("radarRep", {
    competitorId: competitorId(a.competitorSlug),
    linkedinUrl: repUrl(a.n),
    name: `Rep Example${a.n}`,
    title: "Account Executive",
    role: a.role === undefined ? "ae" : a.role,
    isCeo: a.isCeo ?? false,
    pinned: a.pinned ?? false,
    status: a.status ?? "active",
  });
  if (a.baselineDone) {
    // Baselined a week ago, last scanned yesterday (a stale lastSuccessAt
    // would re-baseline the rep, see effectiveMonitorState).
    const since = new Date(Date.now() - 7 * 86_400_000);
    const last = new Date(Date.now() - 86_400_000);
    for (const kind of ["reaction", "comment"]) {
      fakeDb.seed("radarRepMonitor", {
        repId: rep.id,
        kind,
        monitoredSince: since,
        lastSuccessAt: last,
      });
    }
  }
  return rep;
}

export function seedSender(): void {
  fakeDb.seed("radarSettings", {
    slackSenderUserId: "user_example_sender",
    slackSenderEmail: "sender@example.com",
  });
}

export function str(v: FakeRow[string]): string {
  if (typeof v !== "string") throw new Error("expected a string column");
  return v;
}
