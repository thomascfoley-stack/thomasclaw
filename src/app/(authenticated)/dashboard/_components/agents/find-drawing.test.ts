import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Photo } from "./avatar-upload";
import { readNet } from "./drawing-net";
import { readDrawing, type Pixels } from "./drawing-parts";
import { drawnRig, findDrawing } from "./find-drawing";

const file = readFileSync("public/face/drawing-02034963.bin");
const weights = file.buffer.slice(
  file.byteOffset,
  file.byteOffset + file.length,
);
const net = readNet(weights);

// From here on its marks are shown, more or less (see findFace).
const HINT = 0.2;

type Colour = readonly [number, number, number];
interface Spot {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  colour: Colour;
}

// Ovals on a plain ground, in pixels, softened a little at their edges.
function paint(width: number, height: number, ground: Colour, spots: Spot[]) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i += 1) {
    const [x, y] = [(i % width) + 0.5, Math.floor(i / width) + 0.5];
    let colour = [...ground];
    for (const { cx, cy, rx, ry, colour: own } of spots) {
      const far = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const edge = (1 - far) * Math.min(rx, ry) + 0.5;
      const cover = Math.min(1, Math.max(0, edge));
      colour = colour.map((old, k) => old + (own[k]! - old) * cover);
    }
    data.set(colour, i * 4);
  }
  return { data, width, height } satisfies Pixels;
}

const BLUE: Colour = [196, 226, 240];
const ORANGE: Colour = [240, 150, 60];
const WHITE: Colour = [255, 255, 255];
const DARK: Colour = [30, 26, 30];

// A round face with two eyes and a mouth, `size` pixels across.
function face(x: number, y: number, size: number): Spot[] {
  const at = (cx: number, cy: number, rx: number, ry: number, c: Colour) => ({
    cx: x + cx * size,
    cy: y + cy * size,
    rx: rx * size,
    ry: ry * size,
    colour: c,
  });
  return [
    at(0, 0, 0.5, 0.52, ORANGE),
    at(-0.18, -0.07, 0.1, 0.12, WHITE),
    at(-0.18, -0.055, 0.05, 0.06, DARK),
    at(0.18, -0.07, 0.1, 0.12, WHITE),
    at(0.18, -0.055, 0.05, 0.06, DARK),
    at(0, 0.25, 0.15, 0.05, DARK),
  ];
}

const whole = ({ width, height }: Pixels) => {
  const side = Math.max(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
};

describe("readDrawing", () => {
  it("finds the head, the eyes and the mouth of a simple drawing", async () => {
    const picture = paint(384, 384, BLUE, face(192, 192, 260));
    const found = await readDrawing(net, picture);
    expect(found?.sure).toBeGreaterThan(HINT);
    const rig = drawnRig(found!, picture, whole(picture));
    expect(rig.eyes).toHaveLength(2);
    for (const [i, cx] of [145.2, 238.8].entries()) {
      expect(Math.abs(rig.eyes[i]!.cx * 384 - cx)).toBeLessThan(5);
      expect(Math.abs(rig.eyes[i]!.cy * 384 - 173.8)).toBeLessThan(5);
      expect(Math.abs(rig.eyes[i]!.rx * 384 - 26)).toBeLessThan(5);
    }
    expect(Math.abs(rig.mouth!.cx * 384 - 192)).toBeLessThan(8);
    expect(Math.abs(rig.mouth!.cy * 384 - 257)).toBeLessThan(8);
    expect(Math.abs(rig.head.cx * 384 - 192)).toBeLessThan(15);
    expect(Math.abs(rig.head.rx * 384 - 130)).toBeLessThan(25);
  });

  it("finds a small face in the corner of a wide picture", async () => {
    const picture = paint(600, 320, BLUE, face(500, 240, 90));
    const found = await readDrawing(net, picture);
    expect(found?.sure).toBeGreaterThan(HINT);
    const rig = drawnRig(found!, picture, { x: 440, y: 180, side: 120 });
    const [left, right] = rig.eyes;
    expect(Math.abs(440 + left!.cx * 120 - 483.8)).toBeLessThan(3);
    expect(Math.abs(440 + right!.cx * 120 - 516.2)).toBeLessThan(3);
    expect(Math.abs(180 + left!.cy * 120 - 233.7)).toBeLessThan(3);
  });

  it("marks nothing past the edges of the picture", async () => {
    const picture = paint(384, 384, BLUE, face(192, 130, 330));
    const found = await readDrawing(net, picture);
    const { eyes, ears, hair, hands } = found!;
    const parts = [...eyes, ...ears, ...hair, ...hands];
    for (const value of parts.flatMap(({ outline }) => outline.flat())) {
      expect(value).toBeGreaterThan(-0.02);
      expect(value).toBeLessThan(1.02);
    }
  });

  it("isn't sure of pictures without a face", async () => {
    const [head] = face(192, 192, 260);
    const ball = await readDrawing(net, paint(384, 384, BLUE, [head!]));
    expect(ball?.sure ?? 0).toBeLessThan(HINT);
    const empty = await readDrawing(net, paint(384, 384, WHITE, []));
    expect(empty?.sure ?? 0).toBeLessThan(HINT);
  });
});

describe("findDrawing", () => {
  const picture = paint(384, 384, BLUE, face(192, 192, 260));
  const photo = { width: 768, height: 768 } as Photo;
  const post = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("location", { href: "http://localhost/" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(weights)));
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({
          drawImage: () => undefined,
          getImageData: () => picture,
        }),
      }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("does the work in the page when there can be no worker", async () => {
    vi.stubGlobal(
      "Worker",
      class {
        onerror?: () => void;
        postMessage() {
          post();
          setTimeout(() => this.onerror?.());
        }
      },
    );
    const found = await findDrawing(photo);
    expect(post).toHaveBeenCalledOnce();
    expect(found!.sure).toBeGreaterThan(HINT);
    // In the photo's own pixels, twice as many as were looked at.
    const rig = found!.rigOn({ x: 100, y: 100, side: 600 });
    expect(Math.abs(100 + rig.eyes[0]!.cx * 600 - 290.4)).toBeLessThan(10);
    expect(Math.abs(100 + rig.eyes[0]!.cy * 600 - 347.6)).toBeLessThan(10);
  });
});
