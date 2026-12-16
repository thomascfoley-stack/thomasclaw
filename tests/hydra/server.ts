// A stand-in for HydraDB for tests, over real HTTP: nothing here may ever call
// the real one. It behaves as src/server/clients/hydradb.ts expects: what is
// saved is indexed later, strict deletes answer 404 and 409, and a test can make
// it slow, busy, broken or gone (`onRequest`).
//
//   const hydra = await startHydra();
//   Object.assign(env, { HYDRADB_BASE_URL: hydra.url });
//   hydra.allow("key", "database");
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

type Corpus = "memory" | "knowledge";
export type Stored = {
  id: string;
  title: string;
  text: string;
  tags: Record<string, string>;
  indexed: boolean;
};
type Collection = Record<Corpus, Map<string, Stored>>;

export type HydraRequest = {
  method: string;
  path: string;
  key: string;
  collection: string | null;
  // The ids sent or to be deleted.
  ids: string[];
  body: string;
};
// An answer instead of the usual one; "hang up" closes the connection after the
// request was carried out, so that only the answer is lost.
type Answer = { status: number; message?: string } | "hang up" | void;

type Item = { id: string; title: string; text: string; tags: Stored["tags"] };
type Result = { id: string; status: string; error?: string };

const words = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export class HydraStandIn {
  url = "";
  readonly requests: HydraRequest[] = [];
  // What each key can reach. A deleted database is gone from here.
  private readonly keys = new Map<string, Set<string>>();
  private readonly databases = new Map<string, Map<string, Collection>>();
  // Indexing ends at once, or when a test says so (finishIndexing).
  indexesAtOnce = true;
  // Called before each request is carried out, in which a test can also wait.
  onRequest: (request: HydraRequest) => Answer | Promise<Answer> = () =>
    undefined;
  // Items it refuses, by themselves or together with everything sent with them,
  // and items it says nothing about.
  refusesItem: (item: Item) => boolean = () => false;
  refusesRequestWith: (item: Item) => boolean = () => false;
  ignores: (item: Item) => boolean = () => false;
  // Words that mean the same to it.
  private readonly sameMeaning = new Map<string, string>();
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      void this.answer(request)
        .catch((error: Error) => ({
          status: 500,
          body: { error: { code: "BROKEN_STAND_IN", message: error.message } },
        }))
        .then((answer) => {
          if (answer === null) return request.socket.destroy();
          response.writeHead(answer.status, {
            "content-type": "application/json",
          });
          response.end(JSON.stringify(answer.body));
        });
    });
  }

  async start(port = 0): Promise<this> {
    await new Promise<void>((ready) =>
      this.server.listen(port, "127.0.0.1", ready),
    );
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  // --- What a test sets up and looks at ---

  allow(key: string, database: string): void {
    this.keys.set(key, (this.keys.get(key) ?? new Set()).add(database));
    if (!this.databases.has(database)) this.databases.set(database, new Map());
  }

  revoke(key: string): void {
    this.keys.delete(key);
  }

  deleteDatabase(database: string): void {
    this.databases.delete(database);
    for (const reachable of this.keys.values()) reachable.delete(database);
  }

  means(word: string, other: string): void {
    this.sameMeaning.set(word, other);
  }

  finishIndexing(): void {
    for (const collections of this.databases.values())
      for (const { memory, knowledge } of collections.values())
        for (const item of [...memory.values(), ...knowledge.values()])
          item.indexed = true;
  }

  collections(database: string): string[] {
    return [...(this.databases.get(database)?.keys() ?? [])];
  }

  // Everything kept in a database, by id.
  items(database: string, corpus: Corpus): Map<string, Stored> {
    const all = [...(this.databases.get(database)?.values() ?? [])];
    return new Map(all.flatMap((collection) => [...collection[corpus]]));
  }

  // As if it had been put there by somebody else.
  put(database: string, collection: string, corpus: Corpus, item: Item): void {
    this.open(database, collection)[corpus].set(item.id, {
      ...item,
      indexed: true,
    });
  }

  calls(method: string, path: string): HydraRequest[] {
    return this.requests.filter((r) => r.method === method && r.path === path);
  }

  // --- The service ---

  private open(database: string, name: string): Collection {
    const collections = this.databases.get(database);
    if (!collections) throw new Error(`No database ${database}`);
    const found = collections.get(name);
    if (found) return found;
    const created = { memory: new Map(), knowledge: new Map() };
    collections.set(name, created);
    return created;
  }

  private async answer(
    request: IncomingMessage,
  ): Promise<{ status: number; body: object } | null> {
    const url = new URL(request.url ?? "/", "http://hydra");
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks);
    const type = request.headers["content-type"] ?? "";
    const form = type.startsWith("multipart/")
      ? await new Response(raw, {
          headers: { "content-type": type },
        }).formData()
      : null;
    const json = (
      type.startsWith("application/json") ? JSON.parse(raw.toString()) : {}
    ) as {
      database?: string;
      collection?: string;
      ids?: string[];
      type?: string;
      query?: string;
      max_results?: number;
    };
    const field = (name: "database" | "collection"): string | null => {
      const value =
        form?.get(name) ?? json[name] ?? url.searchParams.get(name) ?? null;
      return typeof value === "string" ? value : null;
    };
    const items = form ? await itemsIn(form) : [];
    const seen: HydraRequest = {
      method: request.method ?? "GET",
      path: url.pathname,
      key: (request.headers.authorization ?? "").replace(/^Bearer /, ""),
      collection: field("collection"),
      ids: json.ids ?? items.map((item) => item.id),
      body: form ? JSON.stringify(items) : raw.toString(),
    };
    this.requests.push(seen);

    const instead = await this.onRequest(seen);
    if (instead && instead !== "hang up") {
      const message = instead.message ?? `Stand-in error ${instead.status}`;
      return { status: instead.status, body: { error: { message } } };
    }
    const reachable = this.keys.get(seen.key);
    const fail = (status: number, code: string, message: string) => ({
      status,
      body: { success: false, data: null, error: { code, message } },
    });
    const ok = (data: object) =>
      instead === "hang up"
        ? null
        : { status: 200, body: { success: true, data, error: null } };
    if (!reachable) {
      // Says the key back, as some services do.
      return fail(401, "UNAUTHORIZED", `Invalid API key: ${seen.key}`);
    }
    const call = `${seen.method} ${seen.path}`;
    if (call === "GET /databases") return ok({ databases: [...reachable] });

    const database = field("database") ?? "";
    const collections = this.databases.get(database);
    if (!collections || !reachable.has(database)) {
      return fail(404, "DATABASE_NOT_FOUND", `No database ${database}`);
    }
    const name = seen.collection ?? "default";
    if (call === "DELETE /databases/collections") {
      return collections.delete(name)
        ? ok({ deleted: true })
        : fail(404, "COLLECTION_NOT_FOUND", `No collection ${name}`);
    }
    if (call === "POST /context/ingest") {
      if (items.some((i) => i.id.includes(",") || this.refusesRequestWith(i))) {
        return fail(400, "INVALID_REQUEST", "An item is invalid");
      }
      const corpus = form?.get("type") === "memory" ? "memory" : "knowledge";
      const into = this.open(database, name)[corpus];
      const results = items
        .filter((item) => !this.ignores(item))
        .map((item): Result => {
          if (this.refusesItem(item)) {
            return { id: item.id, status: "failed", error: "Unsupported" };
          }
          into.set(item.id, { ...item, indexed: this.indexesAtOnce });
          return { id: item.id, status: "queued" };
        });
      return ok({ results });
    }
    const here = collections.get(name);
    const of = here?.[json.type === "memory" ? "memory" : "knowledge"];
    if (call === "DELETE /context") {
      const found = seen.ids.flatMap((id) => of?.get(id) ?? []);
      if (found.length === 0) return fail(404, "NOT_FOUND", "Nothing removed");
      if (found.some((item) => !item.indexed)) {
        return fail(409, "STILL_INDEXING", "An item is still being indexed");
      }
      for (const item of found) of?.delete(item.id);
      return ok({ deleted_count: found.length });
    }
    if (call === "POST /query") {
      const chunks = [...(of?.values() ?? [])]
        .filter((item) => item.indexed)
        .flatMap((item) => this.matches(item, json.query ?? ""))
        .sort((a, b) => b.relevancy_score - a.relevancy_score);
      return ok({ chunks: chunks.slice(0, json.max_results ?? 10) });
    }
    return fail(404, "NOT_FOUND", `No stand-in for ${call}`);
  }

  // By "meaning": how much of the question a piece has, in these words or in
  // ones that mean the same.
  private matches(item: Stored, query: string) {
    const meaning = (word: string) => this.sameMeaning.get(word) ?? word;
    const asked = new Set(words(query).map(meaning));
    const pieces = item.text.match(/[\s\S]{1,2000}/g) ?? [];
    return pieces.flatMap((piece) => {
      const said = new Set(words(piece).map(meaning));
      const hits = [...asked].filter((word) => said.has(word)).length;
      if (hits === 0) return [];
      return [
        {
          id: item.id,
          chunk_content: piece,
          relevancy_score: hits / asked.size,
          source_title: item.title,
          additional_metadata: item.tags,
        },
      ];
    });
  }
}

// What a multipart ingest request holds, as the client sends it.
async function itemsIn(form: FormData): Promise<Item[]> {
  const list = (name: string) => {
    const value = form.get(name);
    return (typeof value === "string" ? JSON.parse(value) : []) as {
      id: string;
      title?: string;
      text?: string;
      additional_metadata?: Record<string, string>;
    }[];
  };
  const files = form.getAll("documents").filter((f) => typeof f !== "string");
  const documents = await Promise.all(
    list("document_metadata").map(async (entry, i) => ({
      id: entry.id,
      title: files[i]?.name ?? "",
      text: (await files[i]?.text()) ?? "",
      tags: entry.additional_metadata ?? {},
    })),
  );
  const memories = list("memories").map((entry) => ({
    id: entry.id,
    title: entry.title ?? "",
    text: entry.text ?? "",
    tags: entry.additional_metadata ?? {},
  }));
  return [...memories, ...documents];
}

export const startHydra = () => new HydraStandIn().start();
