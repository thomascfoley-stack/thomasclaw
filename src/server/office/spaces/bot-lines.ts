import "server-only";
import { db } from "~/server/clients/db";
import {
  HYDRA_MAX_DOCUMENT_BATCH,
  hydraIngestTextDocumentBatch,
  isHydraConfigured,
  type HydraTextDocument,
} from "~/server/clients/hydradb";
import type { OfficeLine } from "../hydra-mirror";
import { spaceCollectionForJob } from "./access";
import { renderSpaceLineDocument } from "./documents";
import { firstName, logSpaceEvent } from "./log";

// When an outside agent reports, the new lines of every bot its owner
// seated with work sharing on also land in those spaces' memory. The seat
// row is the permission: it is deleted with the seat or the membership, so
// a removed member's bots stop flowing at once. Never throws; the push
// already succeeded.

export async function mirrorLinesIntoSpaces(params: {
  userId: string;
  feedName: string;
  lines: OfficeLine[];
  receivedAt: Date;
}): Promise<void> {
  if (!isHydraConfigured() || params.lines.length === 0) return;
  const botIds = [...new Set(params.lines.map((l) => l.bot.id))];
  const seats = await db.officeSpaceSeat
    .findMany({
      where: { userId: params.userId, shareWork: true, botId: { in: botIds } },
      select: {
        id: true,
        botId: true,
        space: { select: { id: true, name: true } },
      },
    })
    .catch(() => []);
  if (seats.length === 0) return;
  const user = await db.user.findUnique({
    where: { id: params.userId },
    select: { name: true, email: true },
  });
  const owner = { name: firstName(user?.name), email: user?.email ?? "" };

  const bySpace = new Map<
    string,
    { name: string; docs: HydraTextDocument[]; labels: Map<string, string>; bots: Set<string> }
  >();
  for (const seat of seats) {
    const entry = bySpace.get(seat.space.id) ?? {
      name: seat.space.name,
      docs: [] as HydraTextDocument[],
      labels: new Map<string, string>(),
      bots: new Set<string>(),
    };
    for (const line of params.lines.filter((l) => l.bot.id === seat.botId)) {
      const doc = renderSpaceLineDocument({
        seatId: seat.id,
        line,
        provenance: {
          spaceId: seat.space.id,
          spaceName: seat.space.name,
          owner,
          bot: { name: line.bot.name, via: params.feedName },
          at: params.receivedAt,
        },
      });
      entry.docs.push(doc);
      entry.labels.set(doc.id, `${line.bot.name}: ${line.text}`);
      entry.bots.add(line.bot.name);
    }
    bySpace.set(seat.space.id, entry);
  }

  for (const [spaceId, entry] of bySpace) {
    if (entry.docs.length === 0) continue;
    const collection = spaceCollectionForJob({ id: spaceId });
    const accepted: string[] = [];
    for (let i = 0; i < entry.docs.length; i += HYDRA_MAX_DOCUMENT_BATCH) {
      const batch = entry.docs.slice(i, i + HYDRA_MAX_DOCUMENT_BATCH);
      try {
        const results = await hydraIngestTextDocumentBatch({
          collection,
          sources: batch,
        });
        for (const r of results) if (r.status !== "failed") accepted.push(r.id);
        const failed = results.filter((r) => r.status === "failed");
        if (failed.length) {
          console.error(
            `[spaces] HydraDB didn't take ${failed.length} of ${batch.length} lines for space ${spaceId}: ${failed[0]?.error ?? "unknown error"}`,
          );
        }
      } catch (error) {
        console.error(
          `[spaces] couldn't mirror lines into space ${spaceId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (accepted.length === 0) continue;
    const botOf = new Map(
      entry.docs.map((d) => [d.id, d.additionalMetadata?.bot ?? null]),
    );
    await db.officeSpaceItem
      .createMany({
        data: accepted.map((hydraId) => ({
          spaceId,
          hydraId,
          kind: "bot_line",
          userId: params.userId,
          botId:
            seats.find(
              (s) =>
                params.lines.find((l) => l.bot.name === botOf.get(hydraId))
                  ?.bot.id === s.botId,
            )?.botId ?? null,
          label: (entry.labels.get(hydraId) ?? "").slice(0, 120),
        })),
        skipDuplicates: true,
      })
      .catch(() => undefined);
    await logSpaceEvent(spaceId, {
      userId: params.userId,
      kind: "shared",
      label: `${[...entry.bots].join(", ")} (via ${params.feedName}) reported ${accepted.length} ${accepted.length === 1 ? "line" : "lines"}`,
    });
  }
}
