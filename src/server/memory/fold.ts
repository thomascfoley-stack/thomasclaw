// What search compares. Text and questions are folded the same way, so
// "Café-Budget" is found by "cafe budget", and "acme/globex" by "globex".

const NOT_A_WORD = /[^\p{L}\p{M}\p{N}]+/gu;

// Accents and vowel points (Latin, Greek, Cyrillic, Hebrew, Arabic). Marks of
// other scripts are letters in their own right and stay.
const ACCENTS = /[\u0300-\u036f\u0591-\u05c7\u064b-\u065f\u0670]/g;

// Letters that no Unicode form takes apart.
const PLAIN: Record<string, string> = {
  ß: "ss",
  æ: "ae",
  œ: "oe",
  ø: "o",
  đ: "d",
  ð: "d",
  ł: "l",
  ı: "i",
  þ: "th",
  // Arabic: two endings that are written either way.
  ة: "ه",
  ى: "ي",
};
const PLAIN_LETTERS = new RegExp(`[${Object.keys(PLAIN).join("")}]`, "g");

// Arabic writes "the" onto the word, with "and", "with", "like" or "for" in
// front of it: الطبيب and طبيب are the same word to somebody searching.
const ARABIC_ARTICLE = /(^| )(?:[وبكف]?ال|لل)(?=\p{Script=Arabic}{3})/gu;

// Scripts written without spaces between words, plus Korean, whose words
// carry their particles. The last one is the long-vowel mark of Japanese,
// which Unicode puts in no script.
const PAIRED_RUN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u30fc]+/gu;

// A run of three becomes two pairs. With the last character too (text, not
// questions), every character starts some word, so a question of one
// character can match by prefix.
function inPairs(run: string, withLast: boolean): string {
  const chars = [...run];
  if (chars.length === 1) return ` ${run} `;
  const pairs = chars.slice(1).map((char, i) => chars[i]! + char);
  if (withLast) pairs.push(chars[chars.length - 1]!);
  return ` ${pairs.join(" ")} `;
}

function fold(text: string, withLast: boolean): string {
  return (
    text
      .toLowerCase()
      .replace(NOT_A_WORD, " ")
      .normalize("NFKD")
      .replace(ACCENTS, "")
      .replace(PLAIN_LETTERS, (letter) => PLAIN[letter] ?? letter)
      // Puts Japanese and Korean syllables back together.
      .normalize("NFC")
      .replace(ARABIC_ARTICLE, "$1")
      .replace(PAIRED_RUN, (run) => inPairs(run, withLast))
      .replace(NOT_A_WORD, " ")
      .trim()
  );
}

export function foldForSearch(text: string): string {
  return fold(text, false);
}

// Words around a hyphen or an ampersand, which people also write as one:
// "e-mail" and "email", "on-site" and "onsite", "AT&T".
const HYPHENATED =
  /(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}\p{N}]+(?:[-\u2010\u2011&][\p{L}\p{M}\p{N}]+)+/gu;
const MAX_JOINED_CHARS = 24;

// Names that Postgres skips as grammar ("will", "don't", "it"), told from it by
// their capitals.
const NAMES =
  /(?<![\p{L}\p{N}])(?:Will(?!\s+(?:I|you|he|she|it|we|they|there|this|that|the|an?|my|your|his|her|our|their)\b)|Don(?!['’]t)|IT)(?![\p{L}\p{N}])/gu;
// In a question without capitals: "who is will?"
const NAME_AT_THE_END = /(?<![\p{L}\p{N}])(?:will|don)(?=[^\p{L}\p{N}]*$)/u;

function joined(word: string): string {
  const one = word.replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  return one.length <= MAX_JOINED_CHARS && /\p{L}/u.test(one) ? one : "";
}
// Not a word Postgres knows, so it keeps it.
const asName = (name: string) => `${name.toLowerCase()}0`;

// The other way to write each of those, put next to it.
function bothWays(text: string): string {
  return text
    .replace(NAMES, (name) => `${name} ${asName(name)}`)
    .replace(HYPHENATED, (word) => `${word} ${joined(word)}`);
}

export function foldQuestion(question: string): string {
  return foldForSearch(
    bothWays(
      question.replace(NAME_AT_THE_END, (name) => `${name} ${asName(name)}`),
    ),
  );
}

// Postgres lowers plain English by itself and the index drops its punctuation
// (PASSAGE_WORDS), so only text with other letters needs a folded copy.
const NEEDS_FOLDING = /[^\u0000-\u007f\p{P}\p{S}\p{Z}\p{C}]/u;

// What to index for a passage instead of its text, or null when the text will
// do.
export function searchTextFor(text: string): string | null {
  return NEEDS_FOLDING.test(text) ? fold(text, true) : null;
}

// What else to find a passage by: the name of its document, so that a question
// naming a file reaches all of it, and the other way to write its words.
export function extraWordsFor(text: string, title = ""): string | null {
  const words = new Set([
    ...(text.match(NAMES) ?? []).map(asName),
    ...(text.match(HYPHENATED) ?? []).map(joined),
  ]);
  return fold(`${bothWays(title)} ${[...words].join(" ")}`, true) || null;
}
