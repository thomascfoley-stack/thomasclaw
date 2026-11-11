import { describe, expect, it } from "vitest";
import {
  characterLimb,
  characterOf,
  characterRects,
  type Character,
  type CharacterView,
} from "./agent-sprites";
import type { Rect } from "./sprites";

const GOLD = "#e8b923";
const front: CharacterView = {
  dir: "down",
  frame: 0,
  shut: false,
  wings: "rest",
};

function owl(look: string, color = "#378ADD"): Character {
  const character = characterOf({ color, look });
  if (!character) throw new Error("expected a character");
  return character;
}

const colors = (rects: Rect[]) => new Set(rects.map((r) => r[4]));
const span = (rects: Rect[]) => ({
  left: Math.min(...rects.map((r) => r[0])),
  right: Math.max(...rects.map((r) => r[0] + r[2])),
  top: Math.min(...rects.map((r) => r[1])),
  bottom: Math.max(...rects.map((r) => r[1] + r[3])),
});

describe("characterOf", () => {
  it("turns a stored look into an owl with its outfit", () => {
    const character = owl("tophat,monocle,suit,cane");
    expect(character.kind).toBe("owl");
    expect(character.color).toBe("#378ADD");
    if (character.kind !== "owl") return;
    expect([...character.outfit].sort()).toEqual([
      "cane",
      "monocle",
      "suit",
      "tophat",
    ]);
  });

  it("reads a plain or unknown look as a bare owl", () => {
    for (const look of ["", "sombrero"]) {
      const character = owl(look);
      expect(character.kind).toBe("owl");
      if (character.kind === "owl") expect(character.outfit.size).toBe(0);
    }
  });

  it("draws a simple shape as a round creature", () => {
    expect(characterOf({ color: "#7F77DD", look: "blob:hex" })).toEqual({
      kind: "blob",
      color: "#7F77DD",
    });
  });

  it("has no sprite for an icon or a bot without a look", () => {
    expect(characterOf({ color: "#7F77DD", look: "icon:rocket" })).toBeNull();
    expect(characterOf(undefined)).toBeNull();
  });

  it("falls back to grey when the colour is not a hex", () => {
    expect(owl("", "pink").color).toBe("#888780");
  });
});

describe("characterRects", () => {
  it("stands an owl on the same grid as the people", () => {
    const box = span(characterRects(owl(""), front));
    expect(box).toEqual({ left: 0, right: 12, top: 3, bottom: 18 });
  });

  it("puts gold on the owl only when it wears some", () => {
    expect(colors(characterRects(owl(""), front)).has(GOLD)).toBe(false);
    for (const piece of ["monocle", "chain", "grill", "cane"]) {
      expect(colors(characterRects(owl(piece), front)).has(GOLD), piece).toBe(
        true,
      );
    }
  });

  it("raises a hat above the head", () => {
    expect(span(characterRects(owl("tophat"), front)).top).toBe(-1);
    expect(span(characterRects(owl("cap"), front)).top).toBe(0);
  });

  it("dresses the body and the wings in a suit or a jacket", () => {
    const bare = colors(characterRects(owl(""), front));
    const suit = colors(characterRects(owl("suit"), front));
    const jacket = colors(characterRects(owl("jacket"), front));
    expect(bare.has("#1f2937")).toBe(false);
    expect(suit.has("#1f2937")).toBe(true);
    expect(suit.has("#dc2626")).toBe(true);
    expect(jacket.has("#7c4a21")).toBe(true);
    expect(characterLimb(owl("suit")).sleeve).toBe("#1f2937");
  });

  it("shows no face from behind and closes the eyes on a blink", () => {
    const eye = "#1c1917";
    expect(colors(characterRects(owl(""), front)).has(eye)).toBe(true);
    expect(
      colors(characterRects(owl(""), { ...front, dir: "up" })).has(eye),
    ).toBe(false);
    expect(
      colors(characterRects(owl(""), { ...front, shut: true })).has(eye),
    ).toBe(false);
  });

  it("mirrors the left profile for the right", () => {
    const left = characterRects(owl("cap,cane"), { ...front, dir: "left" });
    const right = characterRects(owl("cap,cane"), { ...front, dir: "right" });
    expect(right).toEqual(
      left.map(([x, y, w, h, c]) => [12 - x - w, y, w, h, c]),
    );
  });

  it("lifts a foot and a wing on each step of a walk", () => {
    const still = characterRects(owl(""), front);
    const step = characterRects(owl(""), { ...front, frame: 1 });
    expect(step).not.toEqual(still);
    expect(step).not.toEqual(characterRects(owl(""), { ...front, frame: 2 }));
  });

  it("raises a wing for an ask and both when blocked", () => {
    const back = { ...front, dir: "up" as const };
    const rest = span(characterRects(owl(""), back));
    const ask = span(characterRects(owl(""), { ...back, wings: "ask" }));
    const alarm = span(characterRects(owl(""), { ...back, wings: "alarm" }));
    expect(ask.top).toBeLessThan(rest.top);
    expect(ask.right).toBeGreaterThan(rest.right);
    expect(alarm.left).toBeLessThan(rest.left);
    expect(alarm.right).toBeGreaterThan(rest.right);
  });

  it("gives a round creature two eyes that follow where it faces", () => {
    const blob = owl("blob:circle", "#7F77DD");
    const eyes = (dir: CharacterView["dir"]) =>
      characterRects(blob, { ...front, dir })
        .filter((r) => r[4] === "#ffffff")
        .map((r) => r[0]);
    expect(eyes("down")).toEqual([4, 7]);
    expect(eyes("left")).toEqual([2, 5]);
    expect(eyes("right")).toEqual([9, 6]);
    expect(eyes("up")).toEqual([]);
  });
});
