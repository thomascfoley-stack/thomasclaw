// Upload rules shared by the browser (pre-flight checks) and the server
// (enforcement). No server imports here - this file ships to the client.

// Vercel caps a function's request body at 4.5 MB; leave room for the
// multipart envelope.
export const KNOWLEDGE_MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// The formats HydraDB documents as parseable, plus a few plain-text kin.
export const KNOWLEDGE_UPLOAD_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".md",
  ".markdown",
  ".txt",
  ".csv",
  ".json",
  ".html",
  ".htm",
] as const;

export function hasAllowedExtension(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return KNOWLEDGE_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
}
