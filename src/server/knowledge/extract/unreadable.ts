// A file no text could be taken out of. The message is shown as it is.
export class UnreadableFileError extends Error {
  override readonly name = "UnreadableFileError";
}

export type FileText = {
  text: string;
  // The file has more than was read.
  clipped: boolean;
};
