import "server-only";

import type { SdrLane, SdrSettings } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";
import {
  SDR_COMPETITOR_COMPANIES,
  SDR_RESERVED_COMPANIES_SEED,
} from "./config";
import type { SdrRunSettings } from "./context";
import { resolveEmailRamp } from "./lane-settings";
import { SDR_LANES, type JsonValue, type SdrLaneId } from "./types";

const SINGLETON_ID = "singleton";

// The settings singleton, created with the schema defaults on first use. The
// reserved-company and competitor lists are seeded once from config; after
// that only the command center changes them.
export async function getSdrSettings(): Promise<SdrSettings> {
  const row = await db.sdrSettings.upsert({
    where: { id: SINGLETON_ID },
    create: {
      reservedCompanies: [...SDR_RESERVED_COMPANIES_SEED],
      reservedSeededAt: new Date(),
      competitorCompanies: [...SDR_COMPETITOR_COMPANIES],
      competitorSeededAt: new Date(),
    },
    update: {},
  });
  if (row.reservedSeededAt && row.competitorSeededAt) return row;
  return db.sdrSettings.update({
    where: { id: SINGLETON_ID },
    data: {
      ...(row.reservedSeededAt
        ? {}
        : {
            reservedCompanies: [...SDR_RESERVED_COMPANIES_SEED],
            reservedSeededAt: new Date(),
          }),
      ...(row.competitorSeededAt
        ? {}
        : {
            competitorCompanies: [...SDR_COMPETITOR_COMPANIES],
            competitorSeededAt: new Date(),
          }),
    },
  });
}

// Every lane has a row; a missing one is created paused.
export async function getSdrLanes(): Promise<Map<SdrLaneId, SdrLane>> {
  let rows = await db.sdrLane.findMany();
  const missing = SDR_LANES.filter((l) => !rows.some((r) => r.lane === l));
  if (missing.length > 0) {
    await db.sdrLane.createMany({
      data: missing.map((lane) => ({
        lane,
        paused: true,
        pausedReason: "new",
      })),
      skipDuplicates: true,
    });
    rows = await db.sdrLane.findMany();
  }
  const out = new Map<SdrLaneId, SdrLane>();
  for (const lane of SDR_LANES) {
    const row = rows.find((r) => r.lane === lane);
    if (row) out.set(lane, row);
  }
  return out;
}

export function runSettingsOf(s: SdrSettings): SdrRunSettings {
  return {
    operatorMonacoUserId: s.monacoUserId,
    emailCampaignId: s.emailCampaignId,
    emailTemplateId: s.emailTemplateId,
    linkedinCampaignId: s.linkedinCampaignId,
    linearProjectId: s.linearProjectId,
    linearAssigneeEmail: s.linearAssigneeEmail,
    reservedCompanies: s.reservedCompanies,
    competitorCompanies: s.competitorCompanies,
    emailRamp: resolveEmailRamp(s.emailRamp as JsonValue | null),
  };
}

export type SdrKeys = { monaco: string | null; linear: string | null };

// Decrypted only inside a run, for its transports. Never returned to a
// client, logged or put in a prompt.
export function decryptSdrKeys(s: SdrSettings): SdrKeys {
  return {
    monaco: s.monacoApiKey ? decryptSecret(s.monacoApiKey) : null,
    linear: s.linearApiKey ? decryptSecret(s.linearApiKey) : null,
  };
}

// Scheduled runs need the SDR and the lane unpaused; manual runs (canaries,
// dry runs) ignore the pauses but never the kill switch.
export async function isLanePaused(lane: SdrLaneId): Promise<boolean> {
  const [settings, row] = await Promise.all([
    db.sdrSettings.findUnique({
      where: { id: SINGLETON_ID },
      select: { paused: true },
    }),
    db.sdrLane.findUnique({ where: { lane }, select: { paused: true } }),
  ]);
  return (settings?.paused ?? false) || (row?.paused ?? true);
}
