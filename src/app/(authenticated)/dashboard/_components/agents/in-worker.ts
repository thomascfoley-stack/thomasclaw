// Thrown where work can't be done off the page: then the page has to do it.
export class NoWorker extends Error {}

type Ask<Question, Answer> = (
  question: Question,
  // What is handed over instead of copied: it is empty afterwards.
  hand?: Transferable[],
) => Promise<Answer>;

// Puts questions to a worker, which is started with the first one, so that the
// page goes on moving meanwhile. The worker sends back what it was asked with
// the same id, and an error if it failed.
export function inWorker<Question extends object, Answer extends object>(
  start: () => Worker,
): Ask<Question, Answer> {
  const waiting = new Map<
    number,
    { done: (answer: Answer) => void; fail: (reason: Error) => void }
  >();
  let count = 0;
  let worker: Worker | null | undefined;
  const begin = () => {
    try {
      const begun = start();
      begun.onmessage = ({
        data,
      }: MessageEvent<Answer & { id: number; error?: string }>) => {
        const one = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.error) one?.fail(new Error(data.error));
        else one?.done(data);
      };
      // It couldn't be started.
      begun.onerror = () => {
        worker = null;
        waiting.forEach(({ fail }) => fail(new NoWorker()));
        waiting.clear();
      };
      return begun;
    } catch {
      return null;
    }
  };
  return (question, hand = []) =>
    new Promise((done, fail) => {
      if (worker === undefined) worker = begin();
      if (!worker) return fail(new NoWorker());
      const id = (count += 1);
      waiting.set(id, { done, fail });
      worker.postMessage({ ...question, id }, hand);
    });
}
