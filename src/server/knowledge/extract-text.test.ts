import { strToU8, zipSync } from "fflate";
import { existsSync } from "node:fs";
import { constants, createDeflate, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractFileText } from "./extract-text";

const read = (name: string, content: Uint8Array | string) =>
  extractFileText({
    name,
    type: "",
    bytes: new Uint8Array(Buffer.from(content)),
  });

// A PDF of these objects, the first of which is its catalog.
function pdf(objects: (string | Buffer)[], trailer = ""): Buffer {
  const parts = [Buffer.from("%PDF-1.7\n")];
  const starts: number[] = [];
  let length = parts[0]!.length;
  objects.forEach((object, i) => {
    starts.push(length);
    const part = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.from(object),
      Buffer.from("\nendobj\n"),
    ]);
    parts.push(part);
    length += part.length;
  });
  const table = starts
    .map((start) => `${String(start).padStart(10, "0")} 00000 n \n`)
    .join("");
  const size = objects.length + 1;
  parts.push(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${table}trailer\n<</Size ${size}/Root 1 0 R${trailer}>>\nstartxref\n${length}\n%%EOF`,
    ),
  );
  return Buffer.concat(parts);
}

const packed = (data: Buffer) =>
  Buffer.concat([
    Buffer.from(`<</Filter/FlateDecode/Length ${data.length}>>stream\n`),
    data,
    Buffer.from("\nendstream"),
  ]);
const lines = (...texts: string[]) =>
  packed(
    deflateSync(
      Buffer.from(
        `BT /F1 12 Tf 72 700 Td 14 TL ${texts.map((t) => `(${t}) Tj T*`).join(" ")} ET`,
      ),
    ),
  );

// `count` pages that all show the same content.
const pages = (content: Buffer, count = 1, trailer = "") =>
  pdf(
    [
      "<</Type/Catalog/Pages 2 0 R>>",
      `<</Type/Pages/Count ${count}/Kids[${Array.from({ length: count }, (_, i) => `${i + 5} 0 R`).join(" ")}]>>`,
      content,
      "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
      ...Array.from(
        { length: count },
        () =>
          "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 3 0 R/Resources<</Font<</F1 4 0 R>>>>>>",
      ),
    ],
    trailer,
  );

// This many megabytes of spaces, packed about a thousand times smaller.
async function manySpaces(megabytes: number): Promise<Buffer> {
  const deflate = createDeflate({ level: constants.Z_BEST_SPEED });
  const chunks: Buffer[] = [];
  deflate.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise((resolve) => deflate.once("end", resolve));
  const megabyte = Buffer.alloc(1024 * 1024, " ");
  for (let i = 0; i < megabytes; i++) {
    if (!deflate.write(megabyte)) {
      await new Promise((resolve) => deflate.once("drain", resolve));
    }
  }
  deflate.end();
  await done;
  return Buffer.concat(chunks);
}

describe("PDF", () => {
  // Nothing imports it as far as a build can see, so without this a deployed
  // app can't read any PDF.
  it("has the file that reads it shipped with the app", async () => {
    const { default: config } = await import("../../../next.config.js");
    const file = "./src/server/knowledge/extract/pdf-text.mjs";
    expect(config.outputFileTracingIncludes?.["/api/**/*"]).toContain(file);
    expect(config.serverExternalPackages).toContain("unpdf");
    expect(existsSync(file)).toBe(true);
  });

  it("reads the text, with words that were split at the end of a line whole", async () => {
    const file = pages(lines("The quarterly re-", "port is due", "in March."));
    expect(await read("Plan.PDF", file)).toEqual({
      text: "The quarterly report is due\nin March.\n\n",
      clipped: false,
    });
  });

  it("stops when there is more than can be kept, and says so", async () => {
    const file = pages(
      lines(...Array.from({ length: 40 }, () => "long ".repeat(20))),
      90,
    );
    const { text, clipped } = await read("long.pdf", file);
    expect(clipped).toBe(true);
    expect(text.length).toBeGreaterThan(300_000);
    expect(text.length).toBeLessThan(320_000);
  });

  it("refuses a scan, one with a password and a damaged one, in plain words", async () => {
    await expect(read("scan.pdf", pages(lines()))).rejects.toThrow(
      "That PDF has no text in it, only pictures of its pages. Add one with text you can select.",
    );
    const secret = "00".repeat(32);
    const locked = pages(
      lines("secret"),
      1,
      `/ID[<00><00>]/Encrypt<</Filter/Standard/V 1/R 2/P -4/O<${secret}>/U<${secret}>>>`,
    );
    await expect(read("locked.pdf", locked)).rejects.toThrow(
      "That PDF is locked with a password.",
    );
    await expect(read("broken.pdf", "%PDF-1.7 nothing")).rejects.toThrow(
      "That PDF is damaged and couldn't be read.",
    );
  });

  // Each is fine by itself, and together they take more memory than one may.
  it("reads several that come in at once", async () => {
    const texts = Array.from({ length: 60 }, () => "word ".repeat(16));
    const spaces = Buffer.alloc(40 * 1024 * 1024, " ");
    const heavy = pages(
      packed(
        deflateSync(
          Buffer.concat([
            spaces,
            Buffer.from(
              `BT /F1 12 Tf 72 700 Td 14 TL ${texts.map((t) => `(${t}) Tj T*`).join(" ")} ET`,
            ),
          ]),
        ),
      ),
    );
    const all = await Promise.all(
      Array.from({ length: 8 }, (_, i) => read(`${i}.pdf`, heavy)),
    );
    expect(all.every(({ text }) => text.includes("word word"))).toBe(true);
  }, 60_000);

  it("stops one that unpacks to gigabytes, while the server goes on", async () => {
    const bomb = pages(packed(await manySpaces(2_000)));
    expect(bomb.length).toBeLessThan(10 * 1024 * 1024);
    let turns = 0;
    const others = setInterval(() => turns++, 10);
    await expect(read("bomb.pdf", bomb)).rejects.toThrow("too heavy to read");
    clearInterval(others);
    expect(turns).toBeGreaterThan(3);
    expect((await read("ok.pdf", pages(lines("Still here")))).text).toContain(
      "Still here",
    );
  }, 60_000);
});

const docx = (body: string, name = "word/document.xml") =>
  zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "word/media/image1.png": new Uint8Array(200_000).map((_, i) => i * 7),
    [name]: strToU8(
      `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${body}</w:body></w:document>`,
    ),
  });
const paragraph = (text: string, settings = "") =>
  `<w:p><w:pPr>${settings}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;

describe("DOCX", () => {
  it("reads headings, lists, tables and special characters", async () => {
    const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`;
    const body = [
      paragraph("Plan", '<w:pStyle w:val="Heading1"/>'),
      paragraph(
        "Open the Lisbon office",
        '<w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs>',
      ),
      "<w:p><w:r><w:t>Desks &amp; chairs</w:t><w:tab/><w:t>for twelve</w:t><w:br/><w:t>ñandú 東京</w:t></w:r></w:p>",
      paragraph("Sign the lease", '<w:numPr><w:ilvl w:val="0"/></w:numPr>'),
      `<w:tbl><w:tr>${cell("Item")}${cell("Cost")}</w:tr><w:tr>${cell("Desks")}${cell("4200")}</w:tr></w:tbl>`,
      "<w:p><mc:AlternateContent><mc:Choice><w:r><w:t>In a box</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>In a box</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>",
      "<w:p><w:del><w:r><w:delText>taken out</w:delText></w:r></w:del><w:r><w:t>The end</w:t></w:r></w:p>",
    ].join("");
    expect(await read("plan.docx", docx(body))).toEqual({
      text: "# Plan\n\nOpen the Lisbon office\n\nDesks & chairs\tfor twelve\nñandú 東京\n\n- Sign the lease\n\nItem\tCost\nDesks\t4200\n\nIn a box\n\nThe end",
      clipped: false,
    });
    const online = docx(paragraph("Saved online"), "word/document2.xml");
    expect((await read("a.docx", online)).text).toBe("Saved online");
  });

  it("reads a long one up to what can be kept", async () => {
    const body = paragraph("word ".repeat(200)).repeat(400);
    const { text, clipped } = await read("long.docx", docx(body));
    expect(clipped).toBe(true);
    expect(text.length).toBeGreaterThan(299_000);
    expect(text.length).toBeLessThan(310_000);
  });

  it("reads one long line of spaces and tabs as fast as any other", async () => {
    const started = Date.now();
    const gap = " ".repeat(160_000);
    const body = `${paragraph(`a${gap}b`)}${paragraph(`c${gap}\t${gap.slice(0, 80_000)}d`)}`;
    const { text } = await read("gap.docx", docx(body));
    expect(text).toBe(`a${gap}b\n\nc\td`);
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 120_000);

  it("stops inside a paragraph that never ends", async () => {
    const run = `<w:r><w:t>${"word ".repeat(200)}</w:t></w:r>`;
    const file = docx(`<w:p>${run.repeat(2_000)}</w:p>`);
    const { text, clipped } = await read("one.docx", file);
    expect(clipped).toBe(true);
    expect(text.length).toBeGreaterThan(299_000);
    expect(text.length).toBeLessThan(310_000);
  });

  it("stops unpacking one that grows without end", async () => {
    const bomb = docx(" ".repeat(300 * 1024 * 1024));
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const started = Date.now();
    await expect(read("bomb.docx", bomb)).rejects.toThrow(
      "There is no text in it.",
    );
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 30_000);

  it("refuses damaged, locked and old files in plain words", async () => {
    const whole = docx(paragraph("Some text to lose. ".repeat(500)));
    const damaged = "That Word file is damaged and couldn't be read.";
    await expect(read("a.docx", "not a zip")).rejects.toThrow(damaged);
    await expect(read("a.docx", zipSync({ a: strToU8("x") }))).rejects.toThrow(
      damaged,
    );
    const scrambled = whole.slice();
    scrambled.fill(0xff, scrambled.length - 400, scrambled.length - 300);
    await expect(read("a.docx", scrambled)).rejects.toThrow(damaged);
    await expect(
      read("a.docx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2])),
    ).rejects.toThrow("locked with a password or saved in an old format");
  });
});

describe("plain files", () => {
  it("reads them in the encodings people's programs write", async () => {
    const text = async (name: string, bytes: Uint8Array | string) =>
      (await read(name, bytes)).text;
    expect(await text("a.md", "# Café\n\nOuvert")).toBe("# Café\n\nOuvert");
    expect(await text("a.csv", Buffer.from("Société;1", "latin1"))).toBe(
      "Société;1",
    );
    expect(
      await text("a.txt", Buffer.from("\ufeffZoë est là", "utf16le")),
    ).toBe("Zoë est là");
    expect(await text("a.json", '{"city":"Porto"}')).toBe('{"city":"Porto"}');
    expect(
      await text(
        "a.html",
        "<title>Prices</title><script>x()</script><p>Two <b>tiers</b></p>",
      ),
    ).toBe("Prices\n\nTwo tiers");
  });

  it("refuses what isn't text or has none", async () => {
    await expect(
      read("photo.txt", new Uint8Array([0x89, 0x50, 0, 0, 1])),
    ).rejects.toThrow("That file isn't text, so it can't be read.");
    await expect(read("a.html", "<script>x()</script>")).rejects.toThrow(
      "There is no text in it.",
    );
  });
});
