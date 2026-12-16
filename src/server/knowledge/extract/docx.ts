import { Unzip, UnzipInflate } from "fflate";
import { setImmediate } from "node:timers/promises";
import { decodeEntities } from "~/server/clients/web-fetch";
import { type FileText, UnreadableFileError } from "./unreadable";

// Where Word keeps the text ("document2.xml" in files saved by Word online).
const DOCUMENT = /^word\/document\d*\.xml$/;
// Several times what the longest document we keep takes with its formatting.
// Reading stops there, whatever the file says about its own size.
const MAX_XML_BYTES = 24 * 1024 * 1024;
// Unpacked a little at a time: a slice can't grow by more than a thousand
// times, and other requests get their turn in between.
const SLICE_BYTES = 8 * 1024;

const DAMAGED = "That Word file is damaged and couldn't be read.";

async function documentXml(
  bytes: Uint8Array,
): Promise<{ xml: string; clipped: boolean }> {
  const decoder = new TextDecoder();
  let xml = "";
  let size = 0;
  let found = false;
  let done = false;
  const unzip = new Unzip((file) => {
    if (found || !DOCUMENT.test(file.name)) return;
    found = true;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      size += chunk.length;
      xml += decoder.decode(chunk, { stream: !final });
      done ||= final;
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let at = 0; at < bytes.length; at += SLICE_BYTES) {
    const end = at + SLICE_BYTES;
    unzip.push(bytes.subarray(at, end), end >= bytes.length);
    if (done || size > MAX_XML_BYTES) break;
    await setImmediate();
  }
  if (!found || size === 0) throw new Error("no document in it");
  return { xml, clipped: !done };
}

// The paragraphs of a Word document as text: headings with "#", lists with
// "-", the cells of a table next to each other.
export function wordText(xml: string, maxChars: number): FileText {
  let text = "";
  let paragraph = "";
  let prefix = "";
  let tables = 0;
  let inText = false;
  // The settings of a paragraph, where a "tab" is a position on the ruler.
  let inSettings = false;
  let at = 0;
  while (at < xml.length) {
    if (text.length + paragraph.length > maxChars) {
      return { text: text + prefix + paragraph, clipped: true };
    }
    const open = xml.indexOf("<", at);
    const close = open < 0 ? -1 : xml.indexOf(">", open);
    if (close < 0) break;
    if (inText) paragraph += decodeEntities(xml.slice(at, open));
    at = close + 1;
    const tag = /^<(\/?)(?:\w+:)?(\w+)/.exec(xml.slice(open, open + 60));
    if (!tag) continue;
    const ends = tag[1] === "/";
    const empty = xml[close - 1] === "/";
    switch (tag[2]) {
      case "t":
        inText = !ends && !empty;
        break;
      case "pPr":
        inSettings = !ends && !empty;
        break;
      case "pStyle": {
        const style = /"(Title|Heading ?([1-6]))"/i.exec(
          xml.slice(open, close),
        );
        if (style) prefix = `${"#".repeat(Number(style[2] ?? 1))} `;
        break;
      }
      case "numPr":
        prefix ||= "- ";
        break;
      case "tab":
        if (!inSettings) paragraph += "\t";
        break;
      case "br":
      case "cr":
        paragraph += "\n";
        break;
      case "noBreakHyphen":
        paragraph += "-";
        break;
      case "p":
        if (!ends && !empty) break;
        if (paragraph.trim()) text += prefix + paragraph.trim();
        text += tables > 0 ? " " : "\n\n";
        paragraph = "";
        prefix = "";
        break;
      case "tbl":
        tables = Math.max(0, tables + (ends ? -1 : 1));
        if (tables === 0) text += "\n";
        break;
      case "tc":
        if (ends) text += "\t";
        break;
      case "tr":
        if (ends) text += "\n";
        break;
      // The same content once more, for old versions of Word.
      case "Fallback": {
        if (ends || empty) break;
        const end = xml.indexOf("Fallback>", at);
        at = end < 0 ? xml.length : end + "Fallback>".length;
        break;
      }
    }
  }
  return { text: text + paragraph, clipped: false };
}

// Each gap is matched once, as a whole: a pattern that can start again inside
// one takes minutes for a small file with a long gap.
const tidy = (text: string) =>
  text
    .replace(
      /[ \t]+(\n?)/g,
      (gap, end: string) => end || (gap.includes("\t") ? "\t" : gap),
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();

// What a Word file with a password, and every .doc from before 2007, starts with.
const OLD_OFFICE = [0xd0, 0xcf, 0x11, 0xe0];

export async function readDocx(
  bytes: Uint8Array,
  maxChars: number,
): Promise<FileText> {
  if (OLD_OFFICE.every((byte, i) => bytes[i] === byte)) {
    throw new UnreadableFileError(
      "That Word file is locked with a password or saved in an old format. Save it as a .docx without a password and add that.",
    );
  }
  const unpacked = await documentXml(bytes).catch(() => {
    throw new UnreadableFileError(DAMAGED);
  });
  const { text, clipped } = wordText(unpacked.xml, maxChars);
  return { text: tidy(text), clipped: clipped || unpacked.clipped };
}
