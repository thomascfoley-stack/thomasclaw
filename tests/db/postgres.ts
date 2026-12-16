// A real Postgres for tests that mocks can't prove: PGlite (Postgres compiled
// to WebAssembly, installed with the Prisma CLI), behind a socket so the app's
// own Prisma client talks to it. In memory, private to the test file.
//
//   const postgres = await startPostgres();      // every migration applied
//   process.env.DATABASE_URL = postgres.url;
//   const { db } = await import("~/server/clients/db");   // after the line above
//
// PGlite is one engine: a connection holds it from its first message until its
// transaction ends. So a query on `db` awaited inside an open `$transaction`
// never finishes here; use `tx` throughout (and it would be a bug anyway).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PGLITE = `${ROOT}node_modules/.pnpm/node_modules/@electric-sql/pglite/dist/`;
const MIGRATIONS = `${ROOT}prisma/migrations/`;

// The part of PGlite used here: it is not a dependency of ours, so its types
// can't be imported.
type Engine = {
  exec(sql: string): Promise<object[]>;
  execProtocolRaw(message: Uint8Array): Promise<Uint8Array>;
  close(): Promise<void>;
};
type PgliteModule = {
  PGlite: { create(options: { extensions: object }): Promise<Engine> };
};

export type TestPostgres = {
  url: string;
  // Runs SQL outside the app's client, several statements at once if needed.
  exec(sql: string): Promise<object[]>;
  close(): Promise<void>;
};

export function migrationNames(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((name) => existsSync(`${MIGRATIONS}${name}/migration.sql`))
    .sort();
}

export function migrationSql(name: string): string {
  return readFileSync(`${MIGRATIONS}${name}/migration.sql`, "utf8");
}

export async function startPostgres(
  options: {
    // Stop before this migration, to fill tables the way they were before it.
    before?: string;
  } = {},
): Promise<TestPostgres> {
  if (!existsSync(`${PGLITE}index.js`)) {
    throw new Error("PGlite is missing: it is installed with prisma, by pnpm.");
  }
  const { PGlite } = (await import(`${PGLITE}index.js`)) as PgliteModule;
  const { vector } = (await import(`${PGLITE}vector/index.js`)) as {
    vector: object;
  };
  const engine = await PGlite.create({ extensions: { vector } });
  for (const name of migrationNames()) {
    if (name === options.before) break;
    await engine.exec(migrationSql(name));
  }

  const turns = new Turns();
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    serve(socket, engine, turns);
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address() as net.AddressInfo;

  return {
    url: `postgresql://postgres:postgres@127.0.0.1:${address.port}/postgres?sslmode=disable`,
    exec: async (sql) => {
      const me = {};
      await turns.take(me);
      try {
        return await engine.exec(sql);
      } finally {
        turns.give(me);
      }
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      server.close();
      await engine.close();
    },
  };
}

// Who holds the engine, and who is waiting for it.
class Turns {
  private holder: object | null = null;
  private waiting: { who: object; go: () => void }[] = [];

  take(who: object): Promise<void> {
    if (this.holder === who) return Promise.resolve();
    if (this.holder === null) {
      this.holder = who;
      return Promise.resolve();
    }
    return new Promise((go) => this.waiting.push({ who, go }));
  }

  give(who: object): void {
    this.waiting = this.waiting.filter((w) => w.who !== who);
    if (this.holder !== who) return;
    const next = this.waiting.shift();
    this.holder = next?.who ?? null;
    next?.go();
  }

  holds(who: object): boolean {
    return this.holder === who;
  }
}

const TERMINATE = 0x58; // X
const READY_FOR_QUERY = 0x5a; // Z

// True when an answer ends with "ready for query, not in a transaction".
function isIdle(answer: Uint8Array): boolean {
  const end = answer.length;
  return (
    end >= 6 &&
    answer[end - 6] === READY_FOR_QUERY &&
    answer[end - 2] === 5 &&
    String.fromCharCode(answer[end - 1]!) === "I"
  );
}

function serve(socket: net.Socket, engine: Engine, turns: Turns): void {
  let buffer = Buffer.alloc(0);
  let started = false;
  let closed = false;
  let queue = Promise.resolve();

  const run = (message: Buffer) => {
    queue = queue
      .then(async () => {
        if (closed) return;
        await turns.take(socket);
        // It hung up while waiting: pass the turn on.
        if (closed) return turns.give(socket);
        const answer = await engine.execProtocolRaw(new Uint8Array(message));
        if (answer.length > 0) socket.write(Buffer.from(answer));
        if (isIdle(answer)) turns.give(socket);
      })
      .catch(() => void socket.destroy());
  };

  socket.setNoDelay(true);
  socket.on("error", () => undefined);
  socket.on("data", (data) => {
    buffer = Buffer.concat([buffer, Buffer.from(data)]);
    // One whole message at a time: one type byte (none in the first), then a
    // length. Given several at once, PGlite leaves the rest unread when one
    // ends exactly where its 8 KB buffer does, and the answer never comes.
    for (;;) {
      const at = started ? 1 : 0;
      if (buffer.length < at + 4) return;
      const end = at + buffer.readInt32BE(at);
      if (buffer.length < end) return;
      if (started && buffer[0] === TERMINATE) {
        socket.end();
        return;
      }
      started = true;
      run(buffer.subarray(0, end));
      buffer = buffer.subarray(end);
    }
  });
  socket.on("close", () => {
    closed = true;
    void queue.then(async () => {
      if (turns.holds(socket)) await engine.exec("ROLLBACK");
      turns.give(socket);
    });
  });
}
