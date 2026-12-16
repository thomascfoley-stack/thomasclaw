import { expect, it } from "vitest";
import { createBucketInput } from "./createBucket.schema";
import { createSkillInput } from "./createSkill.schema";
import { generateSkillInput } from "./generateSkill.schema";
import { personalityNameSchema, personalityPromptSchema } from "./personalities";

it("tells people what an empty field needs, in plain words", () => {
  const results = [
    createBucketInput.safeParse({ label: "" }),
    generateSkillInput.safeParse({ description: "" }),
    personalityNameSchema.safeParse(""),
    personalityPromptSchema.safeParse(""),
    createSkillInput.safeParse({
      name: "",
      whenToUse: "",
      instructions: [""],
      requiredInputs: [{ name: "", description: "", required: true }],
    }),
  ];
  const messages = results.flatMap(
    (result) => result.error?.issues.map((issue) => issue.message) ?? [],
  );
  expect(messages).toHaveLength(9);
  expect(messages.join("\n")).not.toMatch(/character|string|required/i);
});
