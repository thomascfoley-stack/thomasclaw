import { describe, expect, it } from "vitest";
import {
  cleanText,
  PASSAGE_CHARS,
  splitPassages,
  storable,
  titleFrom,
} from "./passages";

const sentence = (i: number) => `Sentence number ${i} says something short. `;
const paragraph = (from: number) =>
  Array.from({ length: 12 }, (_, i) => sentence(from + i))
    .join("")
    .trim();

describe("splitPassages", () => {
  const texts: Record<string, string> = {
    prose: Array.from({ length: 40 }, (_, i) => paragraph(i * 12)).join("\n\n"),
    "one long paragraph": Array.from({ length: 300 }, (_, i) =>
      sentence(i),
    ).join(""),
    "lines without full stops": Array.from(
      { length: 300 },
      (_, i) => `row ${i},12,34`,
    ).join("\n"),
    Japanese: "今日は会議がありました。".repeat(400),
    "no place to cut": "x".repeat(5_000),
    "emoji only": "🦞".repeat(3_000),
    "mostly blank": `a${" \n".repeat(4_000)}b`,
  };

  it.each(Object.entries(texts))("loses nothing of %s", (_name, text) => {
    const passages = splitPassages(text);
    expect(passages.join("")).toBe(text);
    expect(passages.length).toBeGreaterThan(1);
    for (const passage of passages) {
      expect(passage.length).toBeGreaterThan(0);
      expect(passage.length).toBeLessThanOrEqual(PASSAGE_CHARS);
      expect(storable(passage)).toBe(passage);
    }
  });

  it("cuts after a paragraph when it can", () => {
    for (const passage of splitPassages(texts.prose!).slice(0, -1)) {
      expect(passage.endsWith("short.\n\n")).toBe(true);
    }
  });

  it("cuts after a sentence otherwise", () => {
    for (const passage of splitPassages(texts["one long paragraph"]!)) {
      expect(passage.trimEnd().endsWith(".")).toBe(true);
    }
    for (const passage of splitPassages(texts.Japanese!)) {
      expect(passage.endsWith("。")).toBe(true);
    }
  });

  it("never ends with a heading, whose text would be in the next one", () => {
    const body = (n: number) => paragraph(n).slice(0, 180 + ((n * 37) % 260));
    const page = (heading: (i: number) => string) =>
      Array.from({ length: 60 }, (_, i) => `${heading(i)}${body(i)}.`).join(
        "\n\n",
      );
    const pages = {
      markdown: page((i) => `## Part ${i}\n\n`),
      "markdown without a blank line": page((i) => `### Part ${i}\n`),
      "a line of its own": page((i) => `Opening hours ${i}\n\n`),
    };
    for (const [name, text] of Object.entries(pages)) {
      const passages = splitPassages(text);
      expect(passages.join("")).toBe(text);
      expect(passages.length).toBeGreaterThan(10);
      const last = passages
        .slice(0, -1)
        .map((p) => p.trimEnd().split("\n").at(-1)!);
      expect([
        name,
        last.filter((line) => /Part \d+$|hours \d+$/.test(line)),
      ]).toEqual([name, []]);
    }
  });

  it("leaves short text alone", () => {
    expect(splitPassages("Hello.")).toEqual(["Hello."]);
    expect(splitPassages("")).toEqual([]);
  });
});

describe("cleanText", () => {
  it("removes what the database can't store", () => {
    expect(cleanText(" a\u0000b ", 100)).toEqual({
      text: "ab",
      clipped: false,
    });
    expect(storable("half \ud83e an emoji")).toBe("half � an emoji");
  });

  it("cuts at the limit and says so, without half an emoji", () => {
    expect(cleanText("abcdef", 3)).toEqual({ text: "abc", clipped: true });
    expect(cleanText("ab🦞", 3)).toEqual({ text: "ab", clipped: true });
    expect(cleanText("abc", 3)).toEqual({ text: "abc", clipped: false });
  });
});

describe("titleFrom", () => {
  it("is the start of the text on one line", () => {
    expect(titleFrom("  A\n\nB\tC ")).toBe("A B C");
    expect(titleFrom("word ".repeat(100)).length).toBeLessThanOrEqual(200);
  });
});
