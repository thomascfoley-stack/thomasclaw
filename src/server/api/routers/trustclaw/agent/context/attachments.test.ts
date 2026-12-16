import { beforeEach, describe, expect, it, vi } from "vitest";
import { APICallError, RetryError } from "ai";

const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("~/server/clients/db", () => ({
  db: { chatAttachment: { findMany: mocks.findMany } },
}));

import {
  loadEarlierFiles,
  pastUserContent,
  REFUSED_MARK,
  retriedAfterRefusal,
  wasRequestRefused,
} from "./attachments";

const MB = 1024 * 1024;

const marker = (id: string, size = 10) => ({
  type: "file-attachment",
  name: `${id}.png`,
  mediaType: "image/png",
  id,
  size,
});
const asked = (...files: object[]) => ({
  role: "user",
  content: [{ type: "text", text: "look" }, ...files],
});
const answered = (extra: object = {}) => ({
  role: "assistant",
  content: [{ type: "text", text: "A cat.", ...extra }],
});

function loadedIds(): string[] {
  const args = mocks.findMany.mock.calls[0]?.[0] as
    | { where: { id: { in: string[] }; instanceId: string } }
    | undefined;
  return args?.where.id.in ?? [];
}

beforeEach(() => {
  mocks.findMany.mockReset().mockResolvedValue([]);
});

describe("loadEarlierFiles", () => {
  it("loads what was attached, within the instance", async () => {
    const data = new Uint8Array([1, 2, 3]);
    mocks.findMany.mockResolvedValue([
      { id: "a", name: "a.png", mimeType: "image/png", data },
    ]);

    const files = await loadEarlierFiles("inst_1", [
      asked(marker("a")),
      answered(),
    ]);

    expect(mocks.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: { in: ["a"] }, instanceId: "inst_1" },
    });
    expect(files.get("a")).toEqual({
      name: "a.png",
      mediaType: "image/png",
      bytes: data,
    });
  });

  it("keeps to the newest eight files", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => asked(marker(`f${i}`)));

    await loadEarlierFiles("inst_1", rows);

    expect(loadedIds()).toEqual([
      "f11",
      "f10",
      "f9",
      "f8",
      "f7",
      "f6",
      "f5",
      "f4",
    ]);
  });

  it("keeps to 3 MB, newest first", async () => {
    await loadEarlierFiles("inst_1", [
      asked(marker("old", 2 * MB)),
      asked(marker("new", 2 * MB)),
    ]);

    expect(loadedIds()).toEqual(["new"]);
  });

  it("keeps to one large text file from before the newest message", async () => {
    const csv = (id: string) => ({
      ...marker(id, 300_000),
      name: `${id}.csv`,
      mediaType: "text/csv",
    });

    await loadEarlierFiles("inst_1", [
      asked(csv("first"), marker("picture")),
      asked(csv("second")),
      asked(csv("a"), csv("b")),
    ]);
    expect(loadedIds()).toEqual(["a", "b", "picture"]);

    mocks.findMany.mockClear();
    await loadEarlierFiles("inst_1", [
      asked(csv("first")),
      asked(csv("second")),
      asked(),
    ]);
    expect(loadedIds()).toEqual(["second"]);
  });

  it("retries a refused message with its own files only", async () => {
    const retried = asked(marker("own"));

    await loadEarlierFiles("inst_1", [
      asked(marker("before")),
      answered(),
      { ...retried, content: retriedAfterRefusal(retried.content) },
    ]);

    expect(loadedIds()).toEqual(["own"]);
  });

  it("sends nothing from before a request the provider refused", async () => {
    await loadEarlierFiles("inst_1", [
      asked(marker("refused")),
      answered(REFUSED_MARK),
      asked(marker("after")),
      answered(),
    ]);

    expect(loadedIds()).toEqual(["after"]);
  });

  it("asks the database nothing when no bytes were kept", async () => {
    const files = await loadEarlierFiles("inst_1", [
      asked({ type: "file-attachment", name: "x.png", mediaType: "image/png" }),
    ]);

    expect(files.size).toBe(0);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});

describe("pastUserContent", () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const earlier = {
    byId: new Map([
      ["a", { name: "a.png", mediaType: "image/png", bytes }],
      ["b", { name: "b.pdf", mediaType: "application/pdf", bytes }],
    ]),
    accepts: { images: true, pdfs: true },
  };

  it("gives a loaded picture back to the model", () => {
    expect(
      pastUserContent("look", asked(marker("a")).content, earlier),
    ).toEqual([
      { type: "text", text: "look" },
      { type: "image", image: bytes, mediaType: "image/png" },
    ]);
  });

  it("names a file that is no longer sent", () => {
    const content = pastUserContent(
      "look",
      asked(marker("z")).content,
      earlier,
    );

    expect(content).toContain("look\n[attached earlier: z.png]");
  });

  it("names the file of a message from before files were kept", () => {
    const content = pastUserContent(
      "",
      [{ type: "file-attachment", name: "x.png", mediaType: "image/png" }],
      earlier,
    );

    expect(content).toContain("[attached earlier: x.png]");
  });

  it("says so when the model can't read PDFs", () => {
    const content = pastUserContent("read it", [marker("b")], {
      ...earlier,
      accepts: { images: true, pdfs: false },
    });

    expect(content).toContain('[Attached PDF "b.pdf" - this model can\'t read');
  });

  it("says so when the model can't look at pictures", () => {
    const content = pastUserContent("look", [marker("a")], {
      ...earlier,
      accepts: { images: false, pdfs: true },
    });

    expect(content).toContain('[Attached picture "a.png" - this model can\'t');
  });
});

describe("wasRequestRefused", () => {
  const failure = (statusCode?: number, message = "no") =>
    new APICallError({
      message,
      url: "https://ai.test",
      requestBodyValues: {},
      statusCode,
    });

  it.each([400, 404, 413, 422])("counts a %i", (status) => {
    expect(wasRequestRefused(failure(status))).toBe(true);
  });

  it.each([401, 402, 403, 429, 500, undefined])(
    "doesn't count a %s",
    (status) => {
      expect(wasRequestRefused(failure(status))).toBe(false);
    },
  );

  it.each(["Your credit balance is too low.", "API key not valid."])(
    "doesn't count a 400 that says: %s",
    (message) => {
      expect(wasRequestRefused(failure(400, message))).toBe(false);
    },
  );

  it("looks inside a retried failure", () => {
    const error = new RetryError({
      message: "gave up",
      reason: "errorNotRetryable",
      errors: [failure(500), failure(400)],
    });

    expect(wasRequestRefused(error)).toBe(true);
    expect(wasRequestRefused(new Error("socket closed"))).toBe(false);
  });
});
