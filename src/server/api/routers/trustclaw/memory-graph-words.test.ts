import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import { sharedWords } from "./memory-graph-words";

// "Globex: 0 2" for a word that the first and the third text share.
const shared = (...texts: string[]) =>
  sharedWords(
    texts.map((text, i) => ({ id: String(i), text })),
    50,
  ).map(({ label, items }) => `${label}: ${items.join(" ")}`);

describe("sharedWords", () => {
  it("finds names and words that two memories share, and nothing else", () => {
    expect(
      shared(
        "Ann prefers tea over coffee.",
        "Ann's birthday is on 12 May, buy her tea.",
        "The user wants short, direct answers.",
        "Globex renews in March.",
        "Renewal call with Globex is on Friday.",
      ),
    ).toEqual(["Globex: 3 4", "Ann: 0 1", "tea: 0 1"]);
  });

  it("links one and many, and any way of writing a word", () => {
    expect(
      shared(
        "Invoices go out on the first Monday",
        "Send the invoice to the café",
        "The Cafe closes at six",
      ),
    ).toEqual(["Cafe: 1 2", "invoice: 0 1"]);
  });

  it("keeps a name in several words whole", () => {
    expect(
      shared(
        "Meet Blue Bottle about the lease",
        "Rent at Blue Bottle is due",
        "We like Blue Bottle",
      ),
    ).toEqual(["Blue Bottle: 0 1 2"]);
    // The shorter name also links the third, so both are worth having.
    expect(
      shared("Lease with Globex Corp", "Dinner at Globex Corp", "Ask Globex"),
    ).toEqual(["Globex: 0 1 2", "Globex Corp: 0 1"]);
  });

  it("keeps an email address whole and leaves web addresses out", () => {
    expect(
      shared(
        "Write to ann@globex.com, see https://docs.example.com/start",
        "ann@globex.com answers on weekdays (https://docs.example.com/faq)",
      ),
    ).toEqual(["ann@globex.com: 0 1"]);
  });

  // Trying every letter of it as the start of an address took minutes.
  it("reads a long text without a space in no time", () => {
    for (const piece of ["\u5bb6", "Ab0", "a.", "a@"]) {
      const text = piece.repeat(20_000 / piece.length);
      const started = performance.now();
      sharedWords(
        [
          { id: "0", text },
          { id: "1", text },
        ],
        50,
      );
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });

  it("works in other languages, without their grammar", () => {
    expect(
      shared(
        "El usuario prefiere el café sin azúcar",
        "Comprar café para la oficina",
        "La reunión con Iberia es el lunes",
        "Reserva de Iberia para el viaje",
      ),
    ).toEqual(["Iberia: 2 3", "café: 0 1"]);
    expect(
      shared("東京オフィスの会議は月曜日です", "田中さんは東京で働いています"),
    ).toEqual(["東京: 0 1"]);
    expect(shared("المكتب في دبي مغلق", "رحلة إلى دبي في الصيف")).toEqual([
      "دبي: 0 1",
    ]);
    expect(shared("회의는 서울 사무실에서", "서울 지점 전화번호")).toEqual([
      "서울: 0 1",
    ]);
  });

  it("drops a word that is nearly everywhere, once there is enough", () => {
    const texts = Array.from(
      { length: 30 },
      (_, i) => `project number${i} ${i < 4 ? "with Globex inside" : ""}`,
    );
    expect(shared(...texts).map((word) => word.split(":")[0])).toEqual([
      "Globex",
      "inside",
    ]);
  });

  it("draws the same link at most twice", () => {
    const twice = "Budget review: travel, hotels, catering and printing";
    expect(shared(twice, twice)).toHaveLength(2);
  });
});
