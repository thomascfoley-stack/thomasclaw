// What the tests of src/server/memory/own-index share: a real Postgres, the
// stand-in HydraDB, and people with a key for it. A test file imports nothing
// else that reads the settings (~/env): they are set here first.
import { startPostgres } from "../db/postgres";
import { startHydra } from "./server";

export const KEY = "hk_test_0123456789abcdef";
export const DATABASE = "notes";

const DAY = 24 * 60 * 60 * 1000;
export const inAWhile = () => Date.now() + DAY;

let people = 0;

export async function startOwnIndex() {
  const postgres = await startPostgres();
  const hydra = await startHydra();
  process.env.DATABASE_URL = postgres.url;
  process.env.ENCRYPTION_KEY = "ab".repeat(32);
  process.env.HYDRADB_BASE_URL = hydra.url;
  const { db } = await import("~/server/clients/db");
  const { env } = await import("~/env");
  const memory = await import("~/server/memory");
  const { copyMemory } = await import("~/server/memory/own-index/copy");
  const { PROBLEM_WORDS } = await import("~/server/memory/own-index/problems");
  const settings = await import("~/server/memory/own-index/settings");

  return {
    postgres,
    hydra,
    db,
    env,
    memory,
    settings,
    words: PROBLEM_WORDS,
    copy: (instanceId: string, until = inAWhile()) =>
      copyMemory(instanceId, { until }),

    // Somebody new, with a key for DATABASE unless told otherwise.
    async person(key: string | null = KEY): Promise<string> {
      const id = `person${++people}`;
      await db.user.create({
        data: {
          id: `user-${id}`,
          name: id,
          email: `${id}@example.com`,
          instances: { create: [{ id }] },
          spacesOwned: { create: [{ id: `space-of-${id}`, name: "Team" }] },
        },
      });
      if (key !== null) {
        hydra.allow(key, DATABASE);
        await settings.connectOwnIndex(
          id,
          { apiKey: key, database: DATABASE },
          { copyMemory: true },
        );
      }
      return id;
    },

    remember: (
      instanceId: string,
      id: string,
      text: string,
      bucket = "general",
    ) => memory.saveMemoryItem({ instanceId }, { id, text, bucket }),
    file: (instanceId: string, id: string, text: string, title = id) =>
      memory.saveDocuments({ instanceId }, [{ id, title, type: "file", text }]),
    forget: (
      instanceId: string,
      id: string,
      kind: "memory" | "document" = "memory",
    ) => memory.removeItems({ instanceId }, kind, [id]),
    status: async (instanceId: string) => {
      const status = await settings.ownIndexStatus(instanceId);
      if (!status) throw new Error("No connection");
      return status;
    },
    // What is in their HydraDB now: "id: text".
    there: (database = DATABASE) =>
      [
        ...hydra.items(database, "memory").values(),
        ...hydra.items(database, "knowledge").values(),
      ]
        .map((item) => `${item.id}: ${item.text}`)
        .sort(),

    async stop() {
      await db.$disconnect();
      await postgres.close();
      await hydra.stop();
    },
  };
}
export type OwnIndex = Awaited<ReturnType<typeof startOwnIndex>>;

// Work for after the answer, as the mocked `after` of next/server collects it.
export class Background {
  private work: (() => Promise<void>)[] = [];
  readonly after = (work: () => Promise<void>) => void this.work.push(work);
  forget(): void {
    this.work = [];
  }
  async run(): Promise<void> {
    while (this.work.length > 0) await this.work.shift()!();
  }
}

// Something a test waits for, and something that waits for the test.
export function gate() {
  let open = () => undefined as void;
  const opened = new Promise<void>((done) => (open = done));
  return { open: () => open(), opened };
}
