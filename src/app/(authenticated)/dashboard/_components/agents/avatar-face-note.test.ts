import { describe, expect, it } from "vitest";
import { DEFAULT_RIG } from "~/lib/live-avatar/rig";
import { faceNote } from "./avatar-face-note";
import type { Looked } from "./avatar-find-face";

const looked = (
  state: Looked["state"],
  doubts: Looked["doubts"] = [],
  otherModel: string | null = null,
): Looked => ({ state, doubts, otherModel });

describe("faceNote", () => {
  it("says nothing about keys or models when none was needed", () => {
    const note = faceNote("sure", null, DEFAULT_RIG);
    expect(note).toMatch(/^Found the face\./);
    expect(note).not.toMatch(/key|AI|model/);
  });

  it("never calls a face found that nobody is sure of", () => {
    for (const state of ["noFace", "needsKey", "cantSee", "failed"] as const) {
      expect(faceNote("unsure", looked(state), DEFAULT_RIG)).toMatch(
        /^This may be the face, but I'm not sure\./,
      );
      expect(faceNote("none", looked(state), DEFAULT_RIG)).toMatch(
        /^I couldn't find the face\. Put the Head mark around the head/,
      );
    }
    expect(faceNote("none", looked("outside"), DEFAULT_RIG)).toMatch(
      /outside this part of the photo/,
    );
  });

  it("says what would help, only when it would", () => {
    const hint = (state: Looked["state"]) =>
      faceNote("none", looked(state), DEFAULT_RIG, "Nothing new.");
    expect(hint("needsKey")).toMatch(/^Nothing new\. Add an AI key/);
    expect(hint("cantSee")).toMatch(/can't look at pictures/);
    expect(hint("failed")).toMatch(
      /couldn't look just now\. Press Auto-fit to have it try again\.$/,
    );
    expect(hint("noFace")).toBe("Nothing new.");
  });

  it("names what is in doubt", () => {
    const note = (...at: Parameters<typeof looked>) =>
      faceNote("none", looked(...at), DEFAULT_RIG);
    expect(note("found", ["mouth"])).toBe(
      "Found the face, but check the mouth.",
    );
    expect(note("found", ["eye0", "eye1", "nose"])).toBe(
      "Found the face, but check both eyes and the nose.",
    );
    expect(note("found", ["eye1"])).toContain("check the right eye.");
    const oneEyed = { ...DEFAULT_RIG, eyes: DEFAULT_RIG.eyes.slice(0, 1) };
    expect(faceNote("none", looked("found", ["eye0"]), oneEyed)).toContain(
      "check the eye.",
    );
  });

  it("names a model that isn't the main one, whatever it saw", () => {
    const told =
      "I showed the picture to My Gemini, because your main model can't look at it.";
    for (const state of ["found", "noFace", "outside", "failed"] as const) {
      for (const before of ["unsure", "none"] as const) {
        const note = faceNote(
          before,
          looked(state, [], "My Gemini"),
          DEFAULT_RIG,
        );
        expect(note).toContain(told);
        expect(note).not.toContain("Your AI model");
        if (state === "failed") {
          expect(note).toMatch(/gave no useful answer\. Press Auto-fit/);
        } else expect(note.endsWith(told)).toBe(true);
      }
    }
  });
});
