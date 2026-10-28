"use client";

import { useState } from "react";
import { BookmarkCheck, Search } from "lucide-react";
import { trpc } from "~/clients/trpc";
import type { RouterOutputs } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { ACCOUNT_MARK_LABELS, TIER_LABELS } from "~/server/radar/config";
import { MarkCandidateList } from "./mark-candidate-list";

type ListMatch = RouterOutputs["radar"]["matchCompanyList"];

// Paste a CRM export (names, domains or LinkedIn company URLs, one per
// line), preview which Radar accounts it names, then mark them.
export function MarkFromList({
  pending,
  onMark,
}: {
  pending: boolean;
  onMark: (companyIds: string[]) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<ListMatch | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const match = trpc.radar.matchCompanyList.useMutation();

  const handleMatch = async () => {
    try {
      const res = await match.mutateAsync({ text });
      setResult(res);
      setSelected(
        new Set(res.matches.filter((m) => !m.markedAs).map((m) => m.companyId)),
      );
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="mark-list-text">Companies from your CRM</Label>
        <Textarea
          id="mark-list-text"
          rows={5}
          value={text}
          placeholder={
            "Acme Inc\nexample.com\nhttps://www.linkedin.com/company/example"
          }
          onChange={(e) => {
            setText(e.target.value);
            setResult(null);
          }}
        />
        <p className="text-muted-foreground text-xs">
          One per line: a name, a domain or a LinkedIn company URL. A CSV column
          pasted as is works.
        </p>
      </div>
      {!result ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={match.isPending || text.trim().length === 0}
          onClick={() => void handleMatch()}
        >
          {match.isPending ? <Spinner /> : <Search />}
          Find matching accounts
        </Button>
      ) : (
        <div className="space-y-3">
          {result.matches.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              None of these are Radar accounts yet.
            </p>
          ) : (
            <MarkCandidateList
              idPrefix="mark-list"
              candidates={result.matches.map((m) => ({
                companyId: m.companyId,
                name: m.name,
                disabled: m.markedAs !== null,
                detail: m.markedAs
                  ? `Already marked ${ACCOUNT_MARK_LABELS[m.markedAs].label}`
                  : [
                      m.tier ? TIER_LABELS[m.tier] : null,
                      `matched "${m.matchedBy}"`,
                    ]
                      .filter((p): p is string => p !== null)
                      .join(" · "),
              }))}
              selected={selected}
              onChange={setSelected}
            />
          )}
          {result.unmatched.length > 0 && (
            <p className="text-muted-foreground text-xs">
              {`No Radar account for ${result.unmatched.length}: ${result.unmatched.slice(0, 8).join(", ")}${result.unmatched.length > 8 ? ", …" : ""}`}
            </p>
          )}
          <Button
            className="w-full"
            disabled={pending || selected.size === 0}
            onClick={() =>
              void onMark([...selected]).then((ok) => {
                if (ok) {
                  setResult(null);
                  setText("");
                  setSelected(new Set());
                }
              })
            }
          >
            {pending ? <Spinner /> : <BookmarkCheck />}
            {`Mark ${selected.size} account${selected.size === 1 ? "" : "s"}`}
          </Button>
        </div>
      )}
    </div>
  );
}
