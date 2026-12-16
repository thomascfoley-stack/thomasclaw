import { extraWordsFor, searchTextFor } from "./fold";
import type { ItemKind } from "./items";
import type { MemoryClient } from "./owner";
import { splitPassages } from "./passages";

export type Passage = {
  text: string;
  searchText: string | null;
  extraWords: string | null;
};

// A memory is one passage, however long.
export function passagesOf(
  kind: ItemKind,
  item: { title: string; text: string },
): Passage[] {
  const document = kind === "document";
  return (document ? splitPassages(item.text) : [item.text]).map((text) => ({
    text,
    searchText: searchTextFor(text),
    extraWords: extraWordsFor(text, document ? item.title : ""),
  }));
}

export function bytesOf(passages: Passage[]): number {
  return passages.reduce(
    (sum, { text, searchText, extraWords }) =>
      sum + Buffer.byteLength(`${text}${searchText ?? ""}${extraWords ?? ""}`),
    0,
  );
}

export async function writePassages(
  tx: MemoryClient,
  ownerId: string,
  kind: ItemKind,
  itemId: string,
  passages: Passage[],
): Promise<void> {
  await tx.memoryPassage.deleteMany({ where: { ownerId, kind, itemId } });
  await tx.memoryPassage.createMany({
    data: passages.map((passage, seq) => ({
      ownerId,
      kind,
      itemId,
      seq,
      ...passage,
    })),
  });
}
