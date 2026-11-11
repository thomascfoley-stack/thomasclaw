import {
  parseAgentLook,
  type AgentOutfit,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { OfficeBot } from "./office-model";
import {
  chairBack,
  drawRects,
  groundShadow,
  handProps,
  mirror,
  mix,
  shade,
  type AvatarState,
  type Rect,
} from "./sprites";
import type { Dir } from "./world-layout";

// The user's agents on the map: each is drawn as the character it has in
// the roster instead of a generated person. An owl in its colour with its
// outfit (top hat, cap, monocle, jacket, suit and tie, gold chain, gold
// teeth, cane), or a simple round creature with two eyes. Same 12x18 grid,
// outline pass and poses as the people in sprites.ts, so name tags,
// bubbles and hit tests line up. An "icon" look has no sprite of its own.

export type Character =
  | { kind: "owl"; color: string; outfit: ReadonlySet<AgentOutfit> }
  | { kind: "blob"; color: string };

type Wings = "rest" | "typeA" | "typeB" | "ask" | "alarm";
export type CharacterView = {
  dir: Dir;
  // 0 standing, 1 and 2 the two steps of a walk.
  frame: number;
  shut: boolean;
  wings: Wings;
};

const FALLBACK_COLOR = "#888780";
const HEX = /^#[0-9a-f]{6}$/i;
const GOLD = "#e8b923";
const INK = "#1f2937";
const BEAK = "#f2a33a";
const EYE = "#1c1917";
const JACKET = "#7c4a21";
const CREAM = "#fde9c9";
const SHIRT = "#f8fafc";
const TIE = "#dc2626";
const CAP = "#2563eb";
const CAP_DARK = "#1d4ed8";
const CANE = "#6b4423";

const cache = new Map<string, Character | null>();

// The sprite for a bot's look, or null when it has none of its own (no
// look, or an icon) and the generated person sprite stands in.
export function characterOf(look: OfficeBot["look"]): Character | null {
  if (!look) return null;
  const key = `${look.color}\n${look.look}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const color = HEX.test(look.color) ? look.color : FALLBACK_COLOR;
  const parsed = parseAgentLook(look.look);
  const character: Character | null =
    parsed.kind === "owl"
      ? { kind: "owl", color, outfit: new Set(parsed.outfit) }
      : parsed.kind === "blob"
        ? { kind: "blob", color }
        : null;
  cache.set(key, character);
  return character;
}

// The colours a character waves and holds things with.
export function characterLimb(character: Character): {
  sleeve: string;
  hand: string;
} {
  if (character.kind === "blob") {
    return { sleeve: shade(character.color, -28), hand: character.color };
  }
  const coat = coatOf(character.outfit);
  return { sleeve: coat ?? shade(character.color, -28), hand: character.color };
}

function coatOf(outfit: ReadonlySet<AgentOutfit>): string | null {
  return outfit.has("suit") ? INK : outfit.has("jacket") ? JACKET : null;
}

function wingRects(wings: Wings, frame: number, color: string): Rect[] {
  if (wings === "ask") {
    return [
      [0, 9, 1, 5, color],
      [11, 4, 1, 6, color],
      [11, 2, 2, 2, color],
    ];
  }
  if (wings === "alarm") {
    return [
      [-1, 3, 2, 6, color],
      [11, 3, 2, 6, color],
    ];
  }
  const left = wings === "typeA" || frame === 1 ? 1 : 0;
  const right = wings === "typeB" || frame === 2 ? 1 : 0;
  return [
    [0, 9 - left, 1, 5, color],
    [11, 9 - right, 1, 5, color],
  ];
}

function hatRects(outfit: ReadonlySet<AgentOutfit>, dir: Dir): Rect[] {
  if (outfit.has("tophat")) {
    return [
      [3, -1, 6, 3, INK],
      [3, 2, 6, 1, TIE],
      [1, 3, 10, 1, INK],
    ];
  }
  if (!outfit.has("cap")) return [];
  const dome: Rect[] = [
    [5, 0, 2, 1, CAP_DARK],
    [3, 1, 6, 1, CAP],
    [2, 2, 8, 2, CAP],
  ];
  if (dir === "up") return [...dome, [4, 4, 4, 1, CAP_DARK]];
  if (dir === "down") return [...dome, [2, 4, 8, 1, CAP_DARK]];
  return [...dome, [-1, 4, 5, 1, CAP_DARK]];
}

function owlFacing(o: Extract<Character, { kind: "owl" }>, v: CharacterView) {
  const c = o.color;
  const coat = coatOf(o.outfit);
  const wing = coat ?? shade(c, -28);
  const has = (piece: AgentOutfit) => o.outfit.has(piece);
  const back = v.dir === "up";
  const out: Rect[] = [
    [1, 3, 1, 1, c],
    [10, 3, 1, 1, c],
    [1, 4, 2, 1, c],
    [9, 4, 2, 1, c],
    [2, 5, 8, 1, c],
    [1, 6, 10, 10, c],
    [2, 16, 8, 1, c],
  ];
  if (coat) {
    out.push([1, 12, 10, 4, coat], [2, 16, 8, 1, coat]);
    if (back) {
      out.push([3, 12, 6, 1, shade(coat, 22)]);
    } else {
      const shirt = has("suit") ? SHIRT : CREAM;
      out.push([4, 12, 4, 2, shirt], [5, 14, 2, 3, shirt]);
      if (has("suit")) out.push([5, 12, 2, 3, TIE]);
      else out.push([6, 14, 1, 1, GOLD], [6, 16, 1, 1, GOLD]);
    }
  } else if (back) {
    const feather = shade(c, -16);
    out.push(
      [3, 8, 6, 1, feather],
      [3, 11, 6, 1, feather],
      [4, 14, 4, 1, feather],
    );
  } else {
    const belly = mix(c, "#ffffff", 0.45);
    const tick = shade(belly, -22);
    out.push(
      [3, 11, 6, 5, belly],
      [4, 16, 4, 1, belly],
      [4, 13, 1, 1, tick],
      [7, 13, 1, 1, tick],
    );
  }
  out.push(...wingRects(v.wings, v.frame, wing));
  if (has("chain")) {
    if (back) out.push([4, 11, 4, 1, GOLD]);
    else {
      out.push(
        [3, 12, 1, 1, GOLD],
        [8, 12, 1, 1, GOLD],
        [4, 13, 1, 1, GOLD],
        [7, 13, 1, 1, GOLD],
        [5, 14, 2, 2, GOLD],
        [5, 14, 1, 1, "#fff3c2"],
      );
    }
  }
  if (back) {
    out.push([5, 16, 2, 2, shade(c, -28)]);
  } else {
    if (has("monocle")) out.push([6, 6, 5, 5, GOLD], [10, 11, 1, 2, GOLD]);
    if (v.shut) {
      const lid = shade(c, -55);
      out.push([2, 8, 3, 1, lid], [7, 8, 3, 1, lid]);
    } else {
      out.push(
        [2, 7, 3, 3, "#ffffff"],
        [7, 7, 3, 3, "#ffffff"],
        [3, 8, 1, 2, EYE],
        [8, 8, 1, 2, EYE],
      );
    }
    out.push([5, 9, 2, 2, BEAK]);
    if (has("grill")) out.push([4, 11, 4, 1, GOLD]);
  }
  out.push(
    [3, v.frame === 1 ? 16 : 17, 2, 1, BEAK],
    [7, v.frame === 2 ? 16 : 17, 2, 1, BEAK],
  );
  out.push(...hatRects(o.outfit, v.dir));
  if (has("cane")) {
    out.push(
      [12, 10, 1, 7, CANE],
      [12, 9, 2, 1, CANE],
      [13, 10, 1, 1, CANE],
      [12, 17, 1, 1, GOLD],
    );
  }
  return out;
}

// In profile, facing left; the caller mirrors it for the right.
function owlProfile(o: Extract<Character, { kind: "owl" }>, v: CharacterView) {
  const c = o.color;
  const coat = coatOf(o.outfit);
  const wing = coat ? shade(coat, 18) : shade(c, -28);
  const has = (piece: AgentOutfit) => o.outfit.has(piece);
  const swing = v.frame === 1 ? -1 : v.frame === 2 ? 1 : 0;
  const out: Rect[] = [
    [4, 3, 1, 1, c],
    [3, 4, 3, 1, c],
    [3, 5, 6, 1, c],
    [2, 6, 8, 10, c],
    [3, 16, 6, 1, c],
    [10, 12, 1, 4, shade(c, -28)],
  ];
  if (coat) {
    out.push(
      [2, 12, 8, 4, coat],
      [3, 16, 6, 1, coat],
      [2, 12, 1, 4, has("suit") ? SHIRT : CREAM],
    );
    if (has("suit")) out.push([2, 13, 1, 2, TIE]);
  } else {
    const belly = mix(c, "#ffffff", 0.45);
    out.push([2, 11, 2, 5, belly], [3, 16, 2, 1, belly]);
  }
  out.push([5, 10 + swing, 4, 5, wing]);
  if (has("chain")) out.push([2, 12, 3, 1, GOLD], [2, 13, 1, 2, GOLD]);
  if (has("monocle")) out.push([1, 6, 5, 5, GOLD], [5, 11, 1, 2, GOLD]);
  if (v.shut) out.push([2, 8, 3, 1, shade(c, -55)]);
  else out.push([2, 7, 3, 3, "#ffffff"], [2, 8, 1, 2, EYE]);
  out.push([0, 9, 2, 1, BEAK], [1, 10, 1, 1, BEAK]);
  if (has("grill")) out.push([1, 11, 2, 1, GOLD]);
  if (v.frame === 1) out.push([3, 17, 2, 1, BEAK], [7, 17, 2, 1, BEAK]);
  else out.push([v.frame === 2 ? 5 : 4, 17, v.frame === 2 ? 2 : 3, 1, BEAK]);
  out.push(...hatRects(o.outfit, "left"));
  if (has("cane")) {
    out.push(
      [-1, 10, 1, 7, CANE],
      [-2, 9, 2, 1, CANE],
      [-2, 10, 1, 1, CANE],
      [-1, 17, 1, 1, GOLD],
    );
  }
  return out;
}

// A round creature: its colour, a highlight and two tall white eyes.
function blobRects(color: string, v: CharacterView): Rect[] {
  const out: Rect[] = [
    [3, 8, 6, 1, color],
    [2, 9, 8, 1, color],
    [1, 10, 10, 7, color],
    [2, 17, 8, 1, color],
    [3, 9, 2, 1, shade(color, 34)],
    [2, 16, 8, 1, shade(color, -20)],
  ];
  if (v.dir === "up") return out;
  const xs = v.dir === "down" ? [4, 7] : [2, 5];
  for (const x of xs) {
    out.push(
      v.shut ? [x, 12, 1, 1, shade(color, -60)] : [x, 11, 1, 3, "#ffffff"],
    );
  }
  return v.dir === "right" ? mirror(out) : out;
}

// Every rectangle of a character in one view, back to front. Pure: the
// same look and view always give the same sprite.
export function characterRects(character: Character, v: CharacterView): Rect[] {
  if (character.kind === "blob") return blobRects(character.color, v);
  if (v.dir === "left") return owlProfile(character, v);
  if (v.dir === "right") return mirror(owlProfile(character, v));
  return owlFacing(character, v);
}

function clipRows(rects: Rect[], below: number): Rect[] {
  return rects.flatMap(([x, y, w, h, c]): Rect[] =>
    y >= below ? [] : [[x, y, w, Math.min(h, below - y), c]],
  );
}

// Draws an agent's character with its feet at (fx, fy) in world pixels,
// in the pose the people use: walking, standing, at a desk from behind
// (typing, a wing up for an ask, both up when blocked), on a bench, in
// bed, smoking or on the court.
export function drawCharacter(
  ctx: CanvasRenderingContext2D,
  s: number,
  character: Character,
  fx: number,
  fy: number,
  st: AvatarState,
) {
  const ox = fx - 6;
  const oy = fy - 17;
  if (st.pose === "sleep") {
    const top = character.kind === "owl" ? 3 : 8;
    const breathe = Math.sin(st.t / 500) > 0 ? 0 : 1;
    const blanket = mix(character.color, "#ffffff", 0.3);
    drawRects(
      ctx,
      s,
      fx - 6,
      fy - 22 - top,
      clipRows(
        characterRects(character, {
          dir: "down",
          frame: 0,
          shut: true,
          wings: "rest",
        }),
        top + 9,
      ),
    );
    drawRects(
      ctx,
      s,
      fx - 7,
      fy - 12,
      [
        [0, 0, 14, 11 + breathe, blanket],
        [0, 0, 14, 2, shade(blanket, 40)],
        [2, 4, 10, 1, shade(blanket, -20)],
      ],
      false,
    );
    return;
  }
  groundShadow(ctx, s, fx, fy);
  const shut = Math.floor(st.t / 180) % 24 === 23;
  if (st.pose === "sit" && st.dir === "up") {
    const tick = Math.floor(st.t / 140) % 2;
    const wings: Wings =
      st.status === "working"
        ? tick
          ? "typeA"
          : "typeB"
        : st.status === "waiting"
          ? "ask"
          : st.status === "blocked"
            ? "alarm"
            : "rest";
    drawRects(
      ctx,
      s,
      ox,
      oy + 1,
      clipRows(
        characterRects(character, { dir: "up", frame: 0, shut, wings }),
        17,
      ),
    );
    drawRects(ctx, s, ox, oy + 1, chairBack(st.back ?? "#4a3f63"));
    return;
  }
  if (st.pose === "sit") {
    drawRects(
      ctx,
      s,
      ox,
      oy,
      characterRects(character, {
        dir: "down",
        frame: 0,
        shut,
        wings: "rest",
      }),
    );
    return;
  }
  const frame = st.pose === "walk" ? st.frame : 0;
  const bob = st.pose === "walk" && frame !== 0 ? -1 : 0;
  const rects = characterRects(character, {
    dir: st.dir,
    frame,
    shut,
    wings: "rest",
  });
  const limb = characterLimb(character);
  const props = handProps(st.pose, st.t, limb.sleeve, limb.hand);
  rects.push(...(st.dir === "right" ? mirror(props) : props));
  drawRects(ctx, s, ox, oy + bob, rects);
}
