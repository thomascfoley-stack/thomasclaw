import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import { pdfText } from "./pdf-text.mjs";
import { type FileText, UnreadableFileError } from "./unreadable";

const THREAD = join(process.cwd(), "src/server/knowledge/extract/pdf-text.mjs");

// After this long it stops at the page it is on and keeps what it has.
const READ_MS = 15_000;
// A page that never ends is stopped from outside.
const KILL_MS = 25_000;
const MB = 1024 * 1024;
// What a thread unpacks isn't counted by Node's own limits for threads, so the
// growth of the whole process is watched. Ordinary PDFs take under 100 MB.
const MAX_GROWTH_BYTES = 300 * MB;
const WATCH_EVERY_MS = 20;

const answer = z.union([
  z.object({ text: z.string(), clipped: z.boolean() }),
  z.object({ error: z.string() }),
]);

const TOO_HEAVY =
  "That PDF is too heavy to read. Split it into smaller ones, or save it as text.";

function runThread(job: {
  bytes: Uint8Array;
  maxChars: number;
  maxMs: number;
}) {
  return new Promise<z.infer<typeof answer>>((resolve, reject) => {
    const before = process.memoryUsage.rss();
    const thread = new Worker(THREAD, {
      workerData: { pdf: job },
      resourceLimits: { maxOldGenerationSizeMb: 300 },
      // It reads what strangers made: it gets nothing it doesn't need.
      env: {},
      execArgv: [],
    });
    const stop = (error: Error) => {
      settle();
      reject(error);
    };
    const watch = setInterval(() => {
      if (process.memoryUsage.rss() - before > MAX_GROWTH_BYTES) {
        stop(new UnreadableFileError(TOO_HEAVY));
      }
    }, WATCH_EVERY_MS);
    const timer = setTimeout(
      () => stop(new UnreadableFileError(TOO_HEAVY)),
      KILL_MS,
    );
    const settle = () => {
      clearInterval(watch);
      clearTimeout(timer);
      void thread.terminate();
    };
    thread.once("message", (message) => {
      settle();
      resolve(answer.parse(message));
    });
    thread.once("error", (error: NodeJS.ErrnoException) => {
      stop(
        error.code === "ERR_WORKER_OUT_OF_MEMORY"
          ? new UnreadableFileError(TOO_HEAVY)
          : error,
      );
    });
    thread.once("exit", () =>
      stop(new Error("The PDF thread gave no answer.")),
    );
  });
}

let lastRead = Promise.resolve();

// One PDF at a time in this process: the memory it takes can only be told from
// the growth of the whole process, which would count the others too.
function inTurn<T>(read: () => Promise<T>): Promise<T> {
  const result = lastRead.then(read);
  lastRead = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export async function readPdf(
  bytes: Uint8Array,
  maxChars: number,
): Promise<FileText> {
  const job = { bytes, maxChars, maxMs: READ_MS };
  const result = await inTurn(() =>
    runThread(job).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
      // A server that was packed without the file above: better unguarded than
      // no PDFs at all.
      console.error("[knowledge] the PDF thread is missing:", error.message);
      return pdfText(job);
    }),
  );
  if ("text" in result) {
    if (result.text.trim()) return result;
    throw new UnreadableFileError(
      "That PDF has no text in it, only pictures of its pages. Add one with text you can select.",
    );
  }
  throw new UnreadableFileError(
    result.error === "PasswordException"
      ? "That PDF is locked with a password. Save a copy without one and add that."
      : "That PDF is damaged and couldn't be read.",
  );
}
