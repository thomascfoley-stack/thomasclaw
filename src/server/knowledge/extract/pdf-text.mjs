// Takes the text out of a PDF. A small PDF can unpack to gigabytes, so pdf.ts
// runs this file as a thread it can stop. It stays plain JavaScript because
// Node starts it from the source folder, outside the bundle (next.config.js).
import { parentPort, workerData } from "node:worker_threads";

/**
 * @typedef {{ bytes: Uint8Array; maxChars: number; maxMs: number }} PdfJob
 * @typedef {{ text: string; clipped: boolean } | { error: string }} PdfAnswer
 */

// Words that were split at the end of a line.
const HYPHENATED = /(\p{L})-\n(?=\p{Ll})/gu;

/**
 * @param {PdfJob} job
 * @returns {Promise<PdfAnswer>}
 */
export async function pdfText({ bytes, maxChars, maxMs }) {
  const stopAt = Date.now() + maxMs;
  const { extractText, getDocumentProxy } = await import("unpdf");
  try {
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    let text = "";
    let clipped = false;
    /** @type {unknown} */
    let failure = null;
    for (let page = 1; page <= pdf.numPages; page++) {
      if (text.length > maxChars || Date.now() > stopAt) {
        clipped = true;
        break;
      }
      try {
        const { text: pages } = await extractText(pdf, { pages: [page] });
        text += `${pages.join("").trim()}\n\n`;
      } catch (error) {
        // The other pages are still worth having.
        failure = error;
      }
    }
    if (!text.trim() && failure) throw failure;
    return { text: text.replace(HYPHENATED, "$1"), clipped };
  } catch (error) {
    return { error: error instanceof Error ? error.name : "Error" };
  }
}

/** @type {{ pdf?: PdfJob } | null} */
const asked = workerData;
if (asked?.pdf) {
  void pdfText(asked.pdf).then((answer) => parentPort?.postMessage(answer));
}
