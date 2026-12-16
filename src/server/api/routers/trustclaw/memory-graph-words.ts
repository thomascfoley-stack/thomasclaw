import { foldForSearch } from "~/server/memory";
import { SMALL_WORDS, SMALL_WORDS_ELSEWHERE } from "./memory-graph-small-words";

// The names and words that link what is saved: the ones at least two items
// share. No AI and no lists of people or companies, only how words are written,
// so it can't say what a word is.

export type SharedWord = {
  // The same however it is written ("Globex", "globex"), for one or many.
  key: string;
  // As it is mostly written.
  label: string;
  // The ids of the items that say it.
  items: string[];
};

type Found = {
  key: string;
  label: string;
  // Written as a name in the middle of a sentence, or in several words.
  name: boolean;
};

// Only tried where such a run begins: from each of its characters, one long text
// without a space takes a minute.
const EMAIL =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const LINK = /\b(?:https?:\/\/|www\.)\S+/giu;
// A word, with what people write inside one: "e-mail", "O'Brien", "Node.js".
const WORD =
  /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-'’.&][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu;
// Written without spaces between words, so a dictionary has to find them.
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]/u;
// What ends a sentence, or anything else a name doesn't run across.
const BREAK = /[^\p{L}\p{N}\s]|\n/u;
const SENTENCE_END = /[.!?:;•*|"“„(\n-]/u;

const MIN_WORD_CHARS = 3;
const MAX_WORD_CHARS = 40;
// Names are found in runs of at most this many words.
const MAX_NAME_WORDS = 4;

const CAPITAL = /^\p{Lu}/u;

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

// One key for "invoice" and "invoices". Only English plurals: in other
// languages the two stay apart, which costs a link and never makes a wrong one.
export function wordKey(label: string): string {
  return foldForSearch(label)
    .split(" ")
    .map((word) =>
      word.length > 4 && /[^isu]s$/.test(word) ? word.slice(0, -1) : word,
    )
    .join(" ");
}

const ACCENTS_AND_APOSTROPHES = /[\u0300-\u036f'’]/g;

function isSmall(word: string, name: boolean): boolean {
  const plain = word
    .toLowerCase()
    .normalize("NFD")
    .replace(ACCENTS_AND_APOSTROPHES, "");
  return (
    SMALL_WORDS.has(plain) ||
    (!name && SMALL_WORDS_ELSEWHERE.has(plain)) ||
    !/\p{L}/u.test(word)
  );
}

// Korean words are short, and so are some names.
function isLongEnough(word: string): boolean {
  const short = CAPITAL.test(word) || /\p{Script=Hangul}/u.test(word);
  return word.length >= (short ? 2 : MIN_WORD_CHARS);
}

const withoutOwner = (word: string) => word.replace(/['’]s$/iu, "");

function unspacedWords(text: string): string[] {
  return [...segmenter.segment(text)].flatMap(({ segment, isWordLike }) =>
    isWordLike && UNSPACED.test(segment) && [...segment].length > 1
      ? [segment]
      : [],
  );
}

// Every name and word of a text that could link it to another. `keys`
// remembers what was worked out before: the same words come back all the time.
export function wordsOf(
  text: string,
  keys = new Map<string, string>(),
): Found[] {
  const found: Found[] = [];
  const add = (label: string, name: boolean) => {
    if (label.length > MAX_WORD_CHARS) return;
    let key = keys.get(label);
    if (key === undefined) {
      key = wordKey(label);
      keys.set(label, key);
    }
    if (key) found.push({ key, label, name });
  };
  for (const [email] of text.matchAll(EMAIL)) add(email.toLowerCase(), true);
  const plain = text.replace(EMAIL, ". ").replace(LINK, ". ");
  if (UNSPACED.test(plain)) {
    for (const word of unspacedWords(plain)) add(word, false);
  }

  let run: string[] = [];
  let runStartsSentence = false;
  const endRun = () => {
    if (run.length > 1) add(run.join(" "), true);
    // "Meet Blue Bottle": the first word may only have its capital from there.
    if (run.length > 2 && runStartsSentence) add(run.slice(1).join(" "), true);
    run = [];
  };
  let end = 0;
  let startsSentence = true;
  for (const match of plain.matchAll(WORD)) {
    const between = plain.slice(end, match.index);
    end = match.index + match[0].length;
    startsSentence ||= SENTENCE_END.test(between);
    if (BREAK.test(between)) endRun();
    const word = withoutOwner(match[0]);
    if (UNSPACED.test(word)) {
      endRun();
      continue;
    }
    const capital = CAPITAL.test(word);
    const name = capital && !startsSentence;
    const small = isSmall(word, name);
    if (capital && !small && run.length < MAX_NAME_WORDS) {
      if (run.length === 0) runStartsSentence = startsSentence;
      run.push(word);
    } else endRun();
    if (!small && isLongEnough(word)) add(word, name);
    if (match[0] !== word) endRun();
    startsSentence = false;
  }
  endRun();
  return found;
}

type Counted = SharedWord & { name: boolean };

// From this many items on, a word that is nearly everywhere links nothing.
const ENOUGH_ITEMS = 20;
const TOO_COMMON = 0.3;
const TOO_COMMON_NAME = 0.6;
// Words that are in exactly the same items say the same link.
const MAX_SAME_ITEMS = 2;

// The words that at least two of these items share, best first: those in most
// items, and names before other words.
export function sharedWords(
  items: { id: string; text: string }[],
  max: number,
): SharedWord[] {
  const all = new Map<
    string,
    { labels: Map<string, number>; items: Set<string>; name: boolean }
  >();
  const keys = new Map<string, string>();
  for (const { id, text } of items) {
    for (const { key, label, name } of wordsOf(text, keys)) {
      let word = all.get(key);
      if (!word) {
        word = { labels: new Map(), items: new Set(), name: false };
        all.set(key, word);
      }
      word.labels.set(label, (word.labels.get(label) ?? 0) + 1);
      word.items.add(id);
      word.name ||= name;
    }
  }

  const shared = [...all].flatMap(([key, word]): Counted[] => {
    const count = word.items.size;
    if (count < 2) return [];
    const share = count / items.length;
    const most = word.name ? TOO_COMMON_NAME : TOO_COMMON;
    if (items.length >= ENOUGH_ITEMS && share > most) return [];
    // A word that only starts sentences is written small, if it ever is.
    const last = (label: string) => CAPITAL.test(label) !== word.name;
    const [label] = [...word.labels].sort(
      ([a, times], [b, others]) =>
        others - times || Number(last(a)) - Number(last(b)),
    )[0]!;
    return [{ key, label, items: [...word.items], name: word.name }];
  });
  shared.sort(
    (a, b) =>
      b.items.length * (b.name ? 2 : 1) - a.items.length * (a.name ? 2 : 1) ||
      b.label.length - a.label.length ||
      a.key.localeCompare(b.key),
  );

  const kept: Counted[] = [];
  const bySameItems = new Map<string, Counted[]>();
  for (const word of shared) {
    if (kept.length >= max) break;
    const same = word.items.join("\n");
    const others = bySameItems.get(same) ?? [];
    // "Globex" next to "Globex Corp", when they always come together.
    const inAnother = others.some((other) =>
      ` ${other.key} `.includes(` ${word.key} `),
    );
    if (inAnother || others.length >= MAX_SAME_ITEMS) continue;
    bySameItems.set(same, [...others, word]);
    kept.push(word);
  }
  return kept.map(({ key, label, items: ids }) => ({ key, label, items: ids }));
}
