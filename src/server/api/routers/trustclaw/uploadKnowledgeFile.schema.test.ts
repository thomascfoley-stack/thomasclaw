import { describe, expect, it } from "vitest";
import { uploadKnowledgeFileInput } from "./uploadKnowledgeFile.schema";

function form(entries: Record<string, string | File>): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

describe("uploadKnowledgeFileInput", () => {
  it("extracts the file and bucket from multipart input", () => {
    const file = new File(["hi"], "notes.md");
    const parsed = uploadKnowledgeFileInput.parse(
      form({ file, bucket: "sales" }),
    );
    expect(parsed.bucket).toBe("sales");
    expect(parsed.file.name).toBe("notes.md");
  });

  it("treats a missing or empty bucket as the default", () => {
    const file = new File(["hi"], "notes.md");
    expect(
      uploadKnowledgeFileInput.parse(form({ file })).bucket,
    ).toBeUndefined();
    expect(
      uploadKnowledgeFileInput.parse(form({ file, bucket: "" })).bucket,
    ).toBeUndefined();
  });

  it("rejects a request with no file", () => {
    const result = uploadKnowledgeFileInput.safeParse(
      form({ bucket: "sales" }),
    );
    expect(result.success).toBe(false);
  });

  it("rejects a non-FormData body", () => {
    expect(uploadKnowledgeFileInput.safeParse({ file: "x" }).success).toBe(
      false,
    );
  });
});
