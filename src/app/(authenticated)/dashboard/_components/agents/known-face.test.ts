import { beforeEach, describe, expect, it, vi } from "vitest";
import { findKnownFace } from "./known-face";
import type { Crop, Face, FacePoints, Mask, Point } from "./known-face-nets";

// Stands in for what the networks see. `away` is how far the nose points to the
// side, in widths of the face.
interface Person {
  x: number;
  y: number;
  tall: number;
  score: number;
  away?: number;
  // How far an eye jumps from one look to the next, in heights of the face.
  jumpy?: number;
  // Upside down: the points are only right when it is looked at that way up.
  over?: boolean;
}
let people: Person[];
let looks = 0;

const inside = (crop: Crop, { x, y }: Point) =>
  Math.max(Math.abs(x - crop.cx), Math.abs(y - crop.cy)) < crop.side / 2;

// The points of a face that count, where they would be on an upright one.
function pointsOf({ x, y, tall, away = 0, jumpy = 0, over }: Person): Point[] {
  const unit = over ? -tall : tall;
  const at = (across: number, down: number) => ({
    x: x + across * unit,
    y: y + down * unit,
  });
  const jump = looks % 2 ? jumpy : 0;
  const points = Array.from({ length: 478 }, () => at(0, 0));
  const ring = (list: number[], cx: number, cy: number, r: number) =>
    list.forEach((p, i) => {
      const turn = Math.PI + (i / list.length) * Math.PI * 2;
      points[p] = at(cx + r * Math.cos(turn), cy + 0.4 * r * Math.sin(turn));
    });
  // prettier-ignore
  {
    ring([33, 246, 161, 160, 159, 158, 157, 173, 133, 155, 154, 153, 145, 144, 163, 7], -0.18, -0.12, 0.09);
    ring([362, 398, 384, 385, 386, 387, 388, 466, 263, 249, 390, 373, 374, 380, 381, 382], 0.18 + jump, -0.12, 0.09);
    ring([61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146], 0, 0.22, 0.15);
    const face = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
    face.forEach((p, i) => {
      const turn = (i / face.length) * Math.PI * 2;
      points[p] = at(0.4 * Math.sin(turn), -0.5 * Math.cos(turn));
    });
  }
  points[1] = at(0.8 * away, 0.05);
  points[64] = at(-0.07, 0.06);
  points[294] = at(0.07, 0.06);
  return points;
}

vi.mock("./known-face-nets", async (original) => ({
  ...(await original<object>()),
  netOf: (name: string) => Promise.resolve({ name, inputShape: [1, 8, 8, 3] }),
  facesIn: (_: unknown, __: unknown, crop: Crop): Face[] =>
    people
      .filter((person) => inside(crop, person))
      .map(({ x, y, tall, score }) => ({
        score,
        x0: x - tall / 2,
        x1: x + tall / 2,
        y0: y - tall / 2,
        y1: y + tall / 2,
        marks: [
          { x: x - 0.18 * tall, y },
          { x: x + 0.18 * tall, y },
        ],
      })),
  pointsIn: (_: unknown, __: unknown, crop: Crop): FacePoints => {
    const person = people.find((one) => inside(crop, one));
    if (!person) return { points: [], score: 0 };
    looks += 1;
    const wrongWay = person.over && Math.cos(crop.angle) > 0;
    const score = wrongWay ? 0.4 : person.score;
    return {
      points: pointsOf({ ...person, over: !!person.over && !wrongWay }),
      score,
    };
  },
  personIn: (_: unknown, __: unknown, crop: Crop): Mask => ({
    crop,
    side: 4,
    cover: new Float32Array(16),
  }),
}));

// From here on its marks are taken as they are (see findFace).
const SURE = 0.7;
const PHOTO = { width: 1600, height: 900 } as HTMLCanvasElement;

describe("findKnownFace", () => {
  beforeEach(() => {
    people = [
      { x: 700, y: 400, tall: 300, score: 0.95 },
      { x: 1300, y: 400, tall: 200, score: 0.95 },
    ];
    const context = {
      fillRect: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      rotate: vi.fn(),
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(8 * 8 * 4) }),
    };
    vi.stubGlobal("document", {
      createElement: () => ({ getContext: () => context }),
    });
  });

  it("marks the face that is most likely meant, on the frame asked for", async () => {
    const found = await findKnownFace(PHOTO);
    expect(found!.sure).toBeGreaterThan(SURE);
    const rig = found!.rigOn({ x: 400, y: 100, side: 600 });
    expect(rig.eyes).toHaveLength(2);
    expect(rig.eyes[0]!.cx).toBeCloseTo((700 - 0.18 * 300 - 400) / 600, 1);
    expect(rig.eyes[0]!.cx).toBeLessThan(rig.eyes[1]!.cx);
    expect(rig.eyes[0]!.outline).toBeDefined();
    expect(rig.mouth!.cy).toBeCloseTo((400 + 0.22 * 300 - 100) / 600, 1);
    // An outlined nose would be cut out of the picture.
    expect(rig.nose!.outline).toBeUndefined();
    // Where no edge can be seen, the head still goes on above the forehead.
    expect(rig.head.cy - rig.head.ry).toBeLessThan((250 - 100) / 600);
  });

  it("looks only for the one in a frame", async () => {
    const frame = { x: 1100, y: 200, side: 400 };
    const rig = (await findKnownFace(PHOTO, frame))!.rigOn(frame);
    expect((rig.eyes[0]!.cx + rig.eyes[1]!.cx) / 2).toBeCloseTo(0.5, 1);
    // Beside them there is nobody, even when the neighbour is in sight.
    const empty = { x: 900, y: 200, side: 250 };
    expect(await findKnownFace(PHOTO, empty)).toBeNull();
  });

  it("isn't sure of a face seen from the side, and leaves out the eye behind", async () => {
    people = [{ x: 800, y: 450, tall: 300, score: 0.95, away: 0.75 }];
    const found = await findKnownFace(PHOTO);
    expect(found!.sure).toBeLessThan(SURE);
    expect(found!.rigOn({ x: 350, y: 0, side: 900 }).eyes).toHaveLength(1);
  });

  it("isn't sure when it can't say where an eye is", async () => {
    people = [{ x: 800, y: 450, tall: 300, score: 0.95, jumpy: 0.025 }];
    expect((await findKnownFace(PHOTO))!.sure).toBeLessThan(SURE);
    people = [{ x: 800, y: 450, tall: 300, score: 0.95, jumpy: 0.01 }];
    expect((await findKnownFace(PHOTO))!.sure).toBeGreaterThan(SURE);
  });

  it("finds a face that is upside down the right way up", async () => {
    people = [{ x: 800, y: 450, tall: 300, score: 0.95, over: true }];
    const found = await findKnownFace(PHOTO);
    expect(found!.sure).toBeGreaterThan(SURE);
    const { eyes, mouth } = found!.rigOn({ x: 350, y: 0, side: 900 });
    expect(mouth!.cy).toBeLessThan(eyes[0]!.cy);
  });

  it("finds nobody when the networks don't see a face", async () => {
    people = [{ x: 800, y: 450, tall: 300, score: 0.2 }];
    expect(await findKnownFace(PHOTO)).toBeNull();
    people = [];
    expect(await findKnownFace(PHOTO)).toBeNull();
  });
});
