import { loadNet } from "./drawing-net";
import { readDrawing, type DrawnFace, type Pixels } from "./drawing-parts";

export interface Question {
  url: string;
  // Without them, what the finder has learned is only loaded.
  pixels?: Pixels;
}
export interface Answer {
  found: DrawnFace | null;
}

async function answer({ url, pixels }: Question): Promise<Answer> {
  const net = await loadNet(url);
  return { found: pixels ? await readDrawing(net, pixels) : null };
}

// Runs the drawings finder off the page (see find-drawing.ts).
self.onmessage = ({ data }: MessageEvent<Question & { id: number }>) => {
  const { id } = data;
  void answer(data).then(
    (said) => self.postMessage({ ...said, id }),
    (error: unknown) =>
      self.postMessage({
        id,
        error: error instanceof Error ? error.message : "It didn't work",
      }),
  );
};
