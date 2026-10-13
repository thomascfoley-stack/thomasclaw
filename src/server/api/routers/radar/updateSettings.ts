import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  getRadarSettings,
  monitoredRolesOf,
  rebaselineNewlyMonitoredRoles,
  scanDaysOf,
} from "~/server/radar/settings";
import { updateSettingsInput } from "./updateSettings.schema";
import { RADAR_SETTINGS_ID, settingsView } from "./query-helpers";

// Partial update of the RadarSettings singleton (created with the schema
// defaults on first write). Records who changed it. Roles switched back on
// re-baseline their reps, so the backlog is not posted one by one. Scan days
// are stored in week order (Mon..Sun).
export const updateSettings = radarProcedure
  .input(updateSettingsInput)
  .mutation(async ({ ctx, input }) => {
    const before = monitoredRolesOf(await getRadarSettings());
    const data = {
      ...input,
      monitoredRoles: input.monitoredRoles
        ? [...new Set(input.monitoredRoles)]
        : undefined,
      scanDays: input.scanDays
        ? scanDaysOf({ scanDays: input.scanDays })
        : undefined,
      updatedByEmail: ctx.session.user.email,
    };
    const row = await db.radarSettings.upsert({
      where: { id: RADAR_SETTINGS_ID },
      create: data,
      update: data,
    });
    await rebaselineNewlyMonitoredRoles(before, monitoredRolesOf(row));
    return settingsView(row);
  });
