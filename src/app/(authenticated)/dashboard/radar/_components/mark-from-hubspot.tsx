"use client";

import { useState } from "react";
import { BookmarkCheck, RefreshCw } from "lucide-react";
import { trpc } from "~/clients/trpc";
import type { RouterOutputs } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { TIER_LABELS } from "~/server/radar/config";
import { MarkCandidateList } from "./mark-candidate-list";

type CrmMatchResult = RouterOutputs["radar"]["matchCrmAccounts"];

// Check the open accounts against the user's own connected HubSpot (read
// only), then mark the matches "In CRM" with the HubSpot record attached.
export function MarkFromHubspot({
  pending,
  onMark,
}: {
  pending: boolean;
  onMark: (
    companyIds: string[],
    crmRefs: Record<string, string>,
  ) => Promise<boolean>;
}) {
  const [result, setResult] = useState<CrmMatchResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const match = trpc.radar.matchCrmAccounts.useMutation();

  const handleMatch = async () => {
    try {
      const res = await match.mutateAsync();
      setResult(res);
      if (res.status === "ok") {
        setSelected(new Set(res.matches.map((m) => m.companyId)));
      }
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const ok = result?.status === "ok" ? result : null;

  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Searches your connected HubSpot by company name and domain for the open
        accounts with the newest activity. Nothing changes in HubSpot.
      </p>
      <Button
        variant="outline"
        className="w-full"
        disabled={match.isPending}
        onClick={() => void handleMatch()}
      >
        {match.isPending ? <Spinner /> : <RefreshCw />}
        {match.isPending
          ? "Checking HubSpot… up to a minute"
          : result
            ? "Check again"
            : "Check HubSpot"}
      </Button>
      {result && result.status !== "ok" && (
        <p className="text-destructive text-sm">{result.message}</p>
      )}
      {ok && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-xs">
            {`Checked ${ok.checked} accounts${ok.truncated ? " (stopped early; check again for the rest)" : ""}. ${ok.matches.length} found in HubSpot.`}
          </p>
          {ok.matches.length > 0 && (
            <>
              <MarkCandidateList
                idPrefix="mark-hubspot"
                candidates={ok.matches.map((m) => ({
                  companyId: m.companyId,
                  name: m.name,
                  detail: [
                    m.tier ? TIER_LABELS[m.tier] : null,
                    `HubSpot: ${m.crmName} (by ${m.matchedBy})`,
                  ]
                    .filter((p): p is string => p !== null)
                    .join(" · "),
                }))}
                selected={selected}
                onChange={setSelected}
              />
              <Button
                className="w-full"
                disabled={pending || selected.size === 0}
                onClick={() =>
                  void onMark(
                    [...selected],
                    Object.fromEntries(
                      ok.matches
                        .filter((m) => selected.has(m.companyId))
                        .map((m) => [m.companyId, m.crmRef]),
                    ),
                  ).then((done) => {
                    if (done) {
                      setResult(null);
                      setSelected(new Set());
                    }
                  })
                }
              >
                {pending ? <Spinner /> : <BookmarkCheck />}
                {`Mark ${selected.size} In CRM`}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
