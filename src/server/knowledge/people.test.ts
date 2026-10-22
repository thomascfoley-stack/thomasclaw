import { describe, expect, it } from "vitest";
import {
  extractEmails,
  formatPeople,
  normalizeEmail,
  parseAddressList,
  peopleTag,
  selfEmailSet,
} from "./people";

// One person, one spelling: the anchors that let HydraDB join a calendar
// invite, an email and a chat turn into one node.

describe("normalizeEmail", () => {
  it("lower-cases, trims, strips brackets and +tags", () => {
    expect(normalizeEmail("  <Sam.Author+news@Acme.Example> ")).toBe(
      "sam.author@acme.example",
    );
  });
  it("rejects things that are not addresses", () => {
    expect(normalizeEmail("not an email")).toBeNull();
    expect(normalizeEmail("@acme.example")).toBeNull();
    expect(normalizeEmail("sam@localhost")).toBeNull();
  });
});

describe("parseAddressList", () => {
  it("handles names, quotes with commas, bare addresses and duplicates", () => {
    expect(
      parseAddressList(
        'Ann Example <ann@example.com>, "Lee, Sam" <SAM@x.io>; bob@example.com, ann@example.com',
      ),
    ).toEqual([
      { name: "Ann Example", email: "ann@example.com" },
      { name: "Lee, Sam", email: "sam@x.io" },
      { name: null, email: "bob@example.com" },
    ]);
  });
  it("is empty for nothing", () => {
    expect(parseAddressList(null)).toEqual([]);
    expect(parseAddressList("  ")).toEqual([]);
  });
});

describe("formatPeople", () => {
  it("writes email-first names and marks the user", () => {
    const self = selfEmailSet(["Me@Example.com", null]);
    expect(
      formatPeople(
        [
          { name: "Ann", email: "ann@example.com" },
          { name: null, email: "me@example.com" },
        ],
        self,
      ),
    ).toBe("Ann <ann@example.com>, me@example.com (me)");
  });
});

describe("extractEmails and peopleTag", () => {
  it("finds every address in prose once, normalised", () => {
    const text =
      "User: ask Sam <Sam+x@acme.example> and priya@acme.example; Sam again sam@acme.example.";
    expect(extractEmails(text)).toEqual(["sam@acme.example", "priya@acme.example"]);
    expect(peopleTag(extractEmails(text))).toEqual({
      people: "sam@acme.example,priya@acme.example",
    });
  });
  it("stays inside the metadata budget and is absent when empty", () => {
    const many = Array.from({ length: 40 }, (_, i) => `person${i}@example.com`);
    const tag = peopleTag(many);
    const people = "people" in tag ? tag.people : "";
    expect(people.length).toBeGreaterThan(0);
    expect(people.length).toBeLessThanOrEqual(400);
    expect(people.split(",").length).toBeLessThanOrEqual(12);
    expect(peopleTag([])).toEqual({});
  });
});
