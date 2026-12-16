import { createHash } from "node:crypto";

export const PASSAGE_CHARS = 1_500;
const TITLE_CHARS = 200;

const HALF_A_PAIR = /[\ud800-\udbff]$/;

// Cuts without leaving half an emoji at the end.
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max).replace(HALF_A_PAIR, "").trimEnd();
}

// Postgres can't store a NUL character, and its JSON refuses half an emoji:
// both turn up in text taken out of files.
export function storable(text: string): string {
  return text.replace(/\u0000/g, "").replace(/\p{Surrogate}/gu, "\ufffd");
}

export function cleanText(
  raw: string,
  max: number,
): { text: string; clipped: boolean } {
  const whole = storable(raw).trim();
  return { text: clip(whole, max), clipped: whole.length > max };
}

export function titleFrom(text: string): string {
  return clip(storable(text).replace(/\s+/g, " ").trim(), TITLE_CHARS);
}

export function contentHash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// Where to cut, best first: after a paragraph, a sentence, a line, a word.
const CUTS = [/\n\s*\n/g, /[.!?…]["')\]”’]*\s+|[。！？]/g, /\n/g, /\s+/g];

// A heading belongs to what follows it: a markdown one, or a short line on its
// own that isn't a sentence or a point of a list.
function endsWithHeading(text: string): boolean {
  const whole = text.trimEnd();
  const at = whole.lastIndexOf("\n") + 1;
  const last = whole.slice(at).trim();
  if (/^#{1,6}\s/.test(last)) return true;
  const alone =
    at === 0 || /\n[^\S\n]*\n$/.test(whole.slice(0, at).slice(-100));
  return (
    alone && last.length < 100 && !/^[-*•|>]|[.!?…:;,。！？)"”'’|]$/.test(last)
  );
}

function cutAt(window: string): number {
  // Any earlier would leave a scrap of a passage.
  const least = window.length / 2;
  let afterHeading = 0;
  for (const cut of CUTS) {
    const ends = [...window.matchAll(cut)]
      .map((match) => match.index + match[0].length)
      .filter((end) => end >= least)
      .reverse();
    const end = ends.find((at) => !endsWithHeading(window.slice(0, at)));
    if (end !== undefined) return end;
    afterHeading ||= ends[0] ?? 0;
  }
  if (afterHeading) return afterHeading;
  return HALF_A_PAIR.test(window) ? window.length - 1 : window.length;
}

// Splits text into passages of about `size` characters that end where a
// paragraph or a sentence does, and never between a heading and its text.
// Joined together they are the text again, to the letter.
export function splitPassages(text: string, size = PASSAGE_CHARS): string[] {
  const passages: string[] = [];
  let start = 0;
  while (text.length - start > size) {
    const end = start + cutAt(text.slice(start, start + size));
    passages.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) passages.push(text.slice(start));
  return passages;
}
