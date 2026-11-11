import { sdrProcedure } from "~/server/api/trpc";
import { createLinearClient } from "~/server/sdr/linear";
import { createMonacoClient } from "~/server/sdr/monaco";
import { decryptSdrKeys, getSdrSettings } from "~/server/sdr/settings";
import { linearCaller, openMonaco } from "~/server/sdr/transport";

type Check = { ok: boolean; detail: string };

function failure(error: Error | null): Check {
  return { ok: false, detail: (error?.message ?? "failed").slice(0, 200) };
}

// Read-only preflight from the command center: Monaco's get_me (and whether
// it is the configured user) and Linear's viewer. Nothing is written.
export const testConnections = sdrProcedure.mutation(async () => {
  const settings = await getSdrSettings();
  let keys: ReturnType<typeof decryptSdrKeys>;
  try {
    keys = decryptSdrKeys(settings);
  } catch (error) {
    const f = failure(error instanceof Error ? error : null);
    return { monaco: f, linear: f };
  }

  let monaco: Check = { ok: false, detail: "No Monaco key set." };
  if (keys.monaco) {
    try {
      const wire = await openMonaco({ url: settings.monacoMcpUrl, apiKey: keys.monaco });
      try {
        const me = await createMonacoClient(wire.caller, {
          lane: "daily_report",
          tools: ["get_me"],
          campaignIds: [],
          sequenceActions: [],
          dryRun: true,
        }).getMe();
        monaco =
          me.userId === settings.monacoUserId
            ? { ok: true, detail: `Connected as ${me.email ?? me.userId}.` }
            : {
                ok: false,
                detail: `The key acts as ${me.email ?? me.userId}, not the configured Monaco user. Runs will stop at preflight.`,
              };
      } finally {
        await wire.close();
      }
    } catch (error) {
      monaco = failure(error instanceof Error ? error : null);
    }
  }

  let linear: Check = { ok: false, detail: "No Linear key set." };
  if (keys.linear) {
    try {
      const viewer = await createLinearClient(linearCaller(keys.linear), {
        lane: "daily_report",
        ops: ["viewer"],
        projectId: settings.linearProjectId,
        assigneeEmail: settings.linearAssigneeEmail,
        dryRun: true,
      }).viewer();
      linear = { ok: true, detail: `Connected as ${viewer.email ?? viewer.id}.` };
    } catch (error) {
      linear = failure(error instanceof Error ? error : null);
    }
  }
  return { monaco, linear };
});
