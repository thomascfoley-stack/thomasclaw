import { describe, expect, it } from "vitest";
import {
  extraWordsFor,
  foldForSearch,
  foldQuestion,
  searchTextFor,
} from "./fold";

describe("foldForSearch", () => {
  it.each([
    ["Café Été", "cafe ete"],
    ["Straße nach Łódź", "strasse nach lodz"],
    ["Ёлка", "елка"],
    ["acme/globex", "acme globex"],
    ["ann.lee@acme-corp.com", "ann lee acme corp com"],
    ["user_name v1.2", "user name v1 2"],
    ["it’s “fine” — really", "it s fine really"],
    ["  ", ""],
    ["?!", ""],
  ])("folds %j to %j", (text, folded) => {
    expect(foldForSearch(text)).toBe(folded);
  });

  it("reads full-width letters and ligatures as plain ones", () => {
    expect(foldForSearch("ＡＢＣ１２３ ﬁnal")).toBe("abc123 final");
  });

  it("pairs up scripts that have no spaces, and leaves the rest", () => {
    expect(foldForSearch("東京駅で会議 at 9")).toBe(
      "東京 京駅 駅で で会 会議 at 9",
    );
    expect(foldForSearch("犬")).toBe("犬");
    expect(foldForSearch("ไทย")).toBe("ไท ทย");
  });

  it("keeps Japanese and Korean syllables whole", () => {
    expect(foldForSearch("がぎ")).toBe("がぎ");
    expect(foldForSearch("한국")).toBe("한국");
  });

  it("gives the same answer for composed and decomposed letters", () => {
    for (const text of ["Café", "がぎぐ", "한국어", "naïve Ångström"]) {
      expect(foldForSearch(text.normalize("NFD"))).toBe(
        foldForSearch(text.normalize("NFC")),
      );
    }
  });
});

describe("searchTextFor", () => {
  it("stores nothing extra for plain English, whatever its punctuation", () => {
    expect(
      searchTextFor(
        "It’s “fine” — see https://acme.com/a_b ✅ (ann@acme.com)…",
      ),
    ).toBeNull();
  });

  it("folds text with other letters", () => {
    expect(searchTextFor("Un Café")).toBe("un cafe");
  });

  it("ends a run with its last character, so one character can be found", () => {
    expect(searchTextFor("黒猫")).toBe("黒猫 猫");
  });
});

describe("foldForSearch in Arabic", () => {
  it("takes off the article, with what is written onto it", () => {
    for (const word of [
      "الطبيب",
      "والطبيب",
      "بالطبيب",
      "للطبيب",
      "ط\u064eب\u0650يب",
    ]) {
      expect([word, foldForSearch(word)]).toEqual([word, "طبيب"]);
    }
    // No word is left of these without it.
    expect(foldForSearch("الله ألم")).toBe("الله الم");
  });

  it("reads the two endings people write either way as one", () => {
    expect(foldForSearch("مدرسة")).toBe(foldForSearch("مدرسه"));
    expect(foldForSearch("مستشفى")).toBe(foldForSearch("مستشفي"));
  });
});

describe("the other way to write a word", () => {
  it.each([
    ["Her e-mail", "email"],
    ["on-site check-in", "onsite checkin"],
    ["AT&T", "att"],
    // Numbers with a dash are no word, and neither is a whole address.
    ["2026-03-14", null],
    ["a-very-long-name-of-a-page-nobody-types", null],
    ["Plain text.", null],
  ])("of %j is %j", (text, words) => {
    expect(extraWordsFor(text)).toBe(words);
  });

  it("tells a name from grammar by its capital", () => {
    expect(extraWordsFor("Lunch with Will and Don from IT")).toBe(
      "will0 don0 it0",
    );
    expect(
      extraWordsFor("Will you come? I will. Don't ask, don the coat, it fits"),
    ).toBeNull();
    expect(foldQuestion("What does Will do?")).toContain("will0");
    expect(foldQuestion("who is will?")).toContain("will0");
    expect(foldQuestion("Will it rain? I will ask")).not.toContain("will0");
  });

  it("goes in front of a document's name, which every passage has", () => {
    expect(extraWordsFor("Rows and rows", "Budget_2026.xlsx")).toBe(
      "budget 2026 xlsx",
    );
    expect(extraWordsFor("Our e-mail", "Été")).toBe("ete email");
  });
});
