import { z } from "zod";
import { SDR_LINEAR_LABELS, SDR_STAGE_LABEL_IDS, type SdrLinearOp } from "./config";
import type { JsonValue, SdrLaneId, SdrStage } from "./types";

// The SDR's Linear client: fixed GraphQL documents, one per named operation,
// scoped to one project. Stage moves can only add and remove "Outreach
// stage" labels, notes are new comments (descriptions are never edited, and
// no relation is ever added), and the only project write is a status update.
// Card text read here is untrusted: code matches it with fixed patterns and
// it never reaches a model.

export type LinearCaller = (
  query: string,
  variables: Record<string, JsonValue>,
) => Promise<JsonValue>;

export type LinearPolicy = {
  lane: SdrLaneId;
  ops: readonly SdrLinearOp[];
  projectId: string;
  assigneeEmail: string;
  dryRun: boolean;
};

const WRITE_OPS: readonly SdrLinearOp[] = [
  "comment",
  "set_stage",
  "post_project_update",
];

export class LinearPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinearPolicyError";
  }
}

export class LinearResponseError extends Error {
  constructor(op: string, detail: string) {
    super(`Linear ${op} returned an unexpected response: ${detail}`);
    this.name = "LinearResponseError";
  }
}

const labelNodes = z.object({
  nodes: z.array(z.object({ id: z.string(), name: z.string() })),
});

const cardNode = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  description: z.string().nullish(),
  createdAt: z.string(),
  labels: labelNodes,
  comments: z
    .object({
      nodes: z.array(z.object({ body: z.string(), createdAt: z.string() })),
    })
    .nullish(),
});
export type LinearCard = {
  id: string;
  identifier: string;
  title: string;
  description: string;
  createdAt: string;
  labelIds: string[];
  notes: { body: string; createdAt: string }[];
};

const pageInfo = z.object({
  hasNextPage: z.boolean(),
  endCursor: z.string().nullish(),
});

const cardsResponse = z.object({
  issues: z.object({ nodes: z.array(cardNode), pageInfo }),
});
const idsResponse = z.object({
  issues: z.object({
    nodes: z.array(z.object({ id: z.string() })),
    pageInfo,
  }),
});
const viewerResponse = z.object({
  viewer: z.object({ id: z.string(), email: z.string().nullish() }),
});
const commentResponse = z.object({
  commentCreate: z.object({ success: z.boolean() }),
});
const stageResponse = z.object({
  issueUpdate: z.object({ success: z.boolean() }),
});
const projectUpdateResponse = z.object({
  projectUpdateCreate: z.object({
    success: z.boolean(),
    projectUpdate: z.object({ id: z.string() }).nullish(),
  }),
});

const CARD_FIELDS = `
  id identifier title description createdAt
  labels { nodes { id name } }
  comments(first: 50, filter: { body: { startsWith: "SDR " } }) { nodes { body createdAt } }
`;

export const LINEAR_DOCUMENTS = {
  viewer: `query SdrViewer { viewer { id email } }`,
  toContactCards: `query SdrToContactCards($projectId: ID!, $direct: ID!, $toContact: ID!, $assignee: String!, $first: Int!, $after: String) {
  issues(
    first: $first
    after: $after
    filter: {
      project: { id: { eq: $projectId } }
      assignee: { email: { eqIgnoreCase: $assignee } }
      and: [
        { labels: { some: { id: { eq: $direct } } } }
        { labels: { some: { id: { eq: $toContact } } } }
      ]
    }
    sort: [{ createdAt: { order: Ascending } }]
  ) {
    nodes { ${CARD_FIELDS} }
    pageInfo { hasNextPage endCursor }
  }
}`,
  toContactIds: `query SdrToContactIds($projectId: ID!, $toContact: ID!, $assignee: String!, $after: String) {
  issues(
    first: 250
    after: $after
    filter: {
      project: { id: { eq: $projectId } }
      assignee: { email: { eqIgnoreCase: $assignee } }
      labels: { some: { id: { eq: $toContact } } }
    }
  ) {
    nodes { id }
    pageInfo { hasNextPage endCursor }
  }
}`,
  findCard: `query SdrFindCard($projectId: ID!, $title: String!) {
  issues(
    first: 5
    filter: {
      project: { id: { eq: $projectId } }
      title: { eqIgnoreCase: $title }
    }
  ) {
    nodes { ${CARD_FIELDS} }
    pageInfo { hasNextPage endCursor }
  }
}`,
  comment: `mutation SdrComment($issueId: String!, $body: String!) {
  commentCreate(input: { issueId: $issueId, body: $body }) { success }
}`,
  setStage: `mutation SdrSetStage($id: String!, $add: [String!]!, $remove: [String!]!) {
  issueUpdate(id: $id, input: { addedLabelIds: $add, removedLabelIds: $remove }) { success }
}`,
  projectUpdate: `mutation SdrProjectUpdate($projectId: String!, $body: String!, $health: ProjectUpdateHealthType!) {
  projectUpdateCreate(input: { projectId: $projectId, body: $body, health: $health }) {
    success
    projectUpdate { id }
  }
}`,
} as const;

function parseWith<T, I>(
  schema: z.ZodType<T, z.ZodTypeDef, I>,
  op: string,
  value: JsonValue,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new LinearResponseError(
      op,
      first ? `${first.path.join(".")}: ${first.message}` : "no data",
    );
  }
  return parsed.data;
}

function toCard(node: z.infer<typeof cardNode>): LinearCard {
  return {
    id: node.id,
    identifier: node.identifier,
    title: node.title,
    description: node.description ?? "",
    createdAt: node.createdAt,
    labelIds: node.labels.nodes.map((l) => l.id),
    notes: node.comments?.nodes ?? [],
  };
}

export const STAGE_LABEL: Record<SdrStage, string> = {
  contacted: SDR_LINEAR_LABELS.contacted,
  interested: SDR_LINEAR_LABELS.interested,
};

export function createLinearClient(caller: LinearCaller, policy: LinearPolicy) {
  async function call(
    op: SdrLinearOp,
    query: string,
    variables: Record<string, JsonValue>,
  ): Promise<JsonValue> {
    if (!policy.ops.includes(op)) {
      throw new LinearPolicyError(
        `Linear ${op} is not on the ${policy.lane} lane's list`,
      );
    }
    if (policy.dryRun && WRITE_OPS.includes(op)) {
      throw new LinearPolicyError(`Linear ${op} refused: dry run`);
    }
    return caller(query, variables);
  }

  return {
    policy,

    async viewer(): Promise<{ id: string; email: string | null }> {
      const res = parseWith(
        viewerResponse,
        "viewer",
        await call("viewer", LINEAR_DOCUMENTS.viewer, {}),
      );
      return { id: res.viewer.id, email: res.viewer.email ?? null };
    },

    // Direct + To contact cards assigned to the operator, oldest first.
    async listToContactCards(a: {
      first: number;
      after: string | null;
    }): Promise<{ cards: LinearCard[]; endCursor: string | null; hasNextPage: boolean }> {
      const res = parseWith(
        cardsResponse,
        "list_to_contact_cards",
        await call("list_to_contact_cards", LINEAR_DOCUMENTS.toContactCards, {
          projectId: policy.projectId,
          direct: SDR_LINEAR_LABELS.direct,
          toContact: SDR_LINEAR_LABELS.toContact,
          assignee: policy.assigneeEmail,
          first: a.first,
          after: a.after,
        }),
      );
      return {
        cards: res.issues.nodes.map(toCard),
        endCursor: res.issues.pageInfo.endCursor ?? null,
        hasNextPage: res.issues.pageInfo.hasNextPage,
      };
    },

    async countToContactCards(maxPages = 10): Promise<number> {
      let after: string | null = null;
      let total = 0;
      for (let page = 0; page < maxPages; page += 1) {
        const res: z.infer<typeof idsResponse> = parseWith(
          idsResponse,
          "count_to_contact_cards",
          await call("count_to_contact_cards", LINEAR_DOCUMENTS.toContactIds, {
            projectId: policy.projectId,
            toContact: SDR_LINEAR_LABELS.toContact,
            assignee: policy.assigneeEmail,
            after,
          }),
        );
        total += res.issues.nodes.length;
        if (!res.issues.pageInfo.hasNextPage) return total;
        after = res.issues.pageInfo.endCursor ?? null;
        if (!after) return total;
      }
      throw new LinearResponseError("count_to_contact_cards", "too many pages");
    },

    // The company's card in the project, by exact title (case-insensitive).
    // More than one match is ambiguous and returns null with the count.
    async findCard(
      title: string,
    ): Promise<{ card: LinearCard | null; matches: number }> {
      const clean = title.trim();
      if (!clean) return { card: null, matches: 0 };
      const res = parseWith(
        cardsResponse,
        "find_card",
        await call("find_card", LINEAR_DOCUMENTS.findCard, {
          projectId: policy.projectId,
          title: clean,
        }),
      );
      const nodes = res.issues.nodes;
      return {
        card: nodes.length === 1 && nodes[0] ? toCard(nodes[0]) : null,
        matches: nodes.length,
      };
    },

    async addNote(issueId: string, body: string): Promise<void> {
      const res = parseWith(
        commentResponse,
        "comment",
        await call("comment", LINEAR_DOCUMENTS.comment, { issueId, body }),
      );
      if (!res.commentCreate.success) {
        throw new LinearResponseError("comment", "success false");
      }
    },

    // Moves a card to one outreach stage: adds that label and removes every
    // other stage label. No other label can be touched.
    async setStage(issueId: string, stage: SdrStage): Promise<void> {
      const add = STAGE_LABEL[stage];
      const remove = SDR_STAGE_LABEL_IDS.filter((id) => id !== add);
      const res = parseWith(
        stageResponse,
        "set_stage",
        await call("set_stage", LINEAR_DOCUMENTS.setStage, {
          id: issueId,
          add: [add],
          remove,
        }),
      );
      if (!res.issueUpdate.success) {
        throw new LinearResponseError("set_stage", "success false");
      }
    },

    async postProjectUpdate(a: {
      body: string;
      health: "onTrack" | "atRisk";
    }): Promise<string | null> {
      const res = parseWith(
        projectUpdateResponse,
        "post_project_update",
        await call("post_project_update", LINEAR_DOCUMENTS.projectUpdate, {
          projectId: policy.projectId,
          body: a.body,
          health: a.health,
        }),
      );
      if (!res.projectUpdateCreate.success) {
        throw new LinearResponseError("post_project_update", "success false");
      }
      return res.projectUpdateCreate.projectUpdate?.id ?? null;
    },
  };
}

export type LinearClient = ReturnType<typeof createLinearClient>;
