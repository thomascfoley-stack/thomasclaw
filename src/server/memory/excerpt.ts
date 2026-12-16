import { foldForSearch, foldQuestion } from "./fold";
import { splitPassages } from "./passages";

const PART_CHARS = 200;

// Enough of a word to know it by in another form: "allergic" and "allergy".
const stem = (word: string) => word.slice(0, Math.max(4, word.length - 3));

// The part of a long text that answers a question best, `max` characters at
// most, with "…" where it was cut.
export function excerpt(text: string, question: string, max: number): string {
  if (text.length <= max) return text;
  const room = max - 2;
  const parts = splitPassages(text, Math.min(PART_CHARS, room));
  const words = parts.map((part) => foldForSearch(part).split(" "));
  const asked = [...new Set(foldQuestion(question).split(" ").map(stem))];
  // Where each word of the question is. One that is everywhere says little
  // about which part to take.
  const places = asked.map((s) =>
    words.flatMap((has, at) => (has.some((w) => w.startsWith(s)) ? [at] : [])),
  );

  const windows = parts.map((_, from) => {
    let to = from;
    let left = room;
    while (to < parts.length && parts[to]!.length <= left) {
      left -= parts[to++]!.length;
    }
    const score = places.reduce(
      (sum, at) =>
        at.some((p) => p >= from && p < to) ? sum + 1 / at.length : sum,
      0,
    );
    return { from, to, score };
  });
  // The ones after the first to reach the end are only shorter.
  const whole = windows.slice(
    0,
    windows.findIndex((w) => w.to === parts.length) + 1,
  );
  // Several can hold the same words: the middle one has the most around them.
  const best = Math.max(...whole.map((w) => w.score));
  const good = whole.filter((w) => w.score === best);
  const { from, to } = good[Math.floor((good.length - 1) / 2)]!;
  return [
    from > 0 ? "…" : "",
    parts.slice(from, to).join("").trim(),
    to < parts.length ? "…" : "",
  ].join("");
}
