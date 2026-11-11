import { SDR_LINEAR_LABELS } from "../config";
import type { LinearCaller } from "../linear";
import type { JsonValue } from "../types";

// An in-memory Linear behind the SDR's fixed GraphQL documents, keyed by
// operation name. Records comments, stage moves and project updates.

function str(v: JsonValue | undefined): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

export type FakeCard = {
  id: string;
  identifier: string;
  title: string;
  description: string;
  createdAt: string;
  labelIds: string[];
  assignee: string;
  comments: { body: string; createdAt: string }[];
};

export class FakeLinear {
  cards: FakeCard[] = [];
  updates: { body: string; health: string }[] = [];
  ops: string[] = [];
  fail: string | null = null;
  private n = 0;

  card(p: Partial<FakeCard> & { title: string }): FakeCard {
    this.n += 1;
    const c: FakeCard = {
      id: `issue_${this.n}`,
      identifier: `GOT-${100 + this.n}`,
      description: "**Tier:** Tier 2",
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, this.n)).toISOString(),
      labelIds: [SDR_LINEAR_LABELS.direct, SDR_LINEAR_LABELS.toContact],
      assignee: "thomas@hydradb.com",
      comments: [],
      ...p,
    };
    this.cards.push(c);
    return c;
  }

  notes(cardId: string): string[] {
    return this.cards.find((c) => c.id === cardId)?.comments.map((c) => c.body) ?? [];
  }

  private node(c: FakeCard): JsonValue {
    return {
      id: c.id,
      identifier: c.identifier,
      title: c.title,
      description: c.description,
      createdAt: c.createdAt,
      labels: { nodes: c.labelIds.map((id) => ({ id, name: id })) },
      comments: {
        nodes: c.comments.filter((x) => x.body.startsWith("SDR ")),
      },
    };
  }

  caller: LinearCaller = (query, variables) => this.handle(query, variables);

  private async handle(query: string, variables: Record<string, JsonValue>): Promise<JsonValue> {
    const op = /(query|mutation)\s+(\w+)/.exec(query)?.[2] ?? "unknown";
    this.ops.push(op);
    if (this.fail) throw new Error(this.fail);
    const v = variables;
    switch (op) {
      case "SdrViewer":
        return { viewer: { id: "user_thomas", email: "thomas@hydradb.com" } };
      case "SdrToContactCards": {
        const list = this.cards
          .filter(
            (c) =>
              c.labelIds.includes(str(v.direct)) &&
              c.labelIds.includes(str(v.toContact)) &&
              c.assignee.toLowerCase() === str(v.assignee).toLowerCase(),
          )
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        const start = v.after ? list.findIndex((c) => c.id === v.after) + 1 : 0;
        const first = Number(v.first);
        const page = list.slice(start, start + first);
        return {
          issues: {
            nodes: page.map((c) => this.node(c)),
            pageInfo: {
              hasNextPage: start + first < list.length,
              endCursor: page[page.length - 1]?.id ?? null,
            },
          },
        };
      }
      case "SdrToContactIds": {
        const list = this.cards.filter((c) => c.labelIds.includes(str(v.toContact)));
        return {
          issues: {
            nodes: list.map((c) => ({ id: c.id })),
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        };
      }
      case "SdrFindCard": {
        const list = this.cards.filter(
          (c) => c.title.toLowerCase() === str(v.title).toLowerCase(),
        );
        return {
          issues: {
            nodes: list.map((c) => this.node(c)),
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        };
      }
      case "SdrComment": {
        const c = this.cards.find((x) => x.id === v.issueId);
        if (!c) throw new Error("issue not found");
        c.comments.push({ body: str(v.body), createdAt: "2026-11-04T14:00:00.000Z" });
        return { commentCreate: { success: true } };
      }
      case "SdrSetStage": {
        const c = this.cards.find((x) => x.id === v.id);
        if (!c) throw new Error("issue not found");
        const add = Array.isArray(v.add) ? v.add.map(str) : [];
        const remove = Array.isArray(v.remove) ? v.remove.map(str) : [];
        c.labelIds = [...c.labelIds.filter((id) => !remove.includes(id)), ...add];
        return { issueUpdate: { success: true } };
      }
      case "SdrProjectUpdate":
        this.updates.push({ body: str(v.body), health: str(v.health) });
        return { projectUpdateCreate: { success: true, projectUpdate: { id: "pu_1" } } };
      default:
        throw new Error(`fake linear: ${op} not supported`);
    }
  }
}
