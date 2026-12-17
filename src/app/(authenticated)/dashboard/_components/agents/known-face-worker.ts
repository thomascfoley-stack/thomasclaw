import { loadNet, type Net } from "./tflite";
import type { Answer, Question } from "./known-face-nets";

// Runs the people finder's networks off the page (see known-face-nets.ts).
const nets = new Map<string, Promise<Net>>();

function netAt(url: string) {
  const had = nets.get(url);
  if (had) return had;
  const next = fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`${url} couldn't be loaded`);
    return loadNet(await response.arrayBuffer());
  });
  nets.set(url, next);
  next.catch(() => nets.delete(url));
  return next;
}

async function answer({ url, input }: Question): Promise<Answer> {
  const net = await netAt(url);
  if (!input) return { shape: net.inputShape };
  return { outputs: net.run(input).map((output) => output.slice()) };
}

self.onmessage = ({ data }: MessageEvent<Question & { id: number }>) => {
  const { id } = data;
  void answer(data).then(
    ({ shape, outputs = [] }) =>
      self.postMessage(
        { id, shape, outputs },
        { transfer: outputs.map(({ buffer }) => buffer) },
      ),
    (error: unknown) =>
      self.postMessage({
        id,
        error: error instanceof Error ? error.message : "It didn't work",
      }),
  );
};
