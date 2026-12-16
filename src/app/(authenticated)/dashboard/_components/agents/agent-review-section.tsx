"use client";

import { trpc } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { AgentScorecard } from "./agent-scorecard";
import { AgentReviewSectionSkeleton } from "./agent-review-section.skeleton";
import { InstructionProposalCard } from "./instruction-proposal-card";

interface AgentReviewSectionProps {
  conversationId: string;
  name: string;
}

// The weekly review in an agent's Work panel: its latest scorecard and
// trend, and the edits it suggests to its own instructions.
export function AgentReviewSection({ conversationId, name }: AgentReviewSectionProps) {
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getAgentReview.useQuery({ conversationId });
  const conversations = trpc.trustclaw.getConversations.useQuery();
  const agent = conversations.data?.conversations.find((c) => c.id === conversationId);

  if (error) {
    return (
      <section className="space-y-1 text-sm">
        <h3 className="text-muted-foreground text-xs font-medium">Weekly review</h3>
        <p className="text-muted-foreground">Couldn&apos;t load the weekly review.</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="text-primary hover:underline"
        >
          Try again
        </button>
      </section>
    );
  }
  if (isLoading || !data) return <AgentReviewSectionSkeleton />;

  return (
    <>
      {data.proposals.length > 0 && agent && (
        <section className="space-y-1">
          <h3 className="text-muted-foreground text-xs font-medium">
            Suggested changes to its instructions
          </h3>
          <ul className="divide-border divide-y">
            {data.proposals.map((proposal) => (
              <InstructionProposalCard key={proposal.id} proposal={proposal} agent={agent} />
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <h3 className="text-muted-foreground text-xs font-medium">Weekly review</h3>
        {data.latest ? (
          <AgentScorecard name={name} latest={data.latest} trend={data.trend} />
        ) : (
          <p className="text-muted-foreground text-sm">
            {data.weeklyReviewOn
              ? `No scorecard yet. Every Friday afternoon ${name} gets one from the week's runs, flags and messages, with a short review and suggestions for its instructions.`
              : `No scorecard yet. Turn on the weekly review under Team and ${name} gets one every Friday.`}
          </p>
        )}
        {data.decided.length > 0 && (
          <div className="space-y-1 pt-1">
            <p className="text-muted-foreground text-xs">Earlier suggestions</p>
            <ul className="space-y-1">
              {data.decided.map((item) => (
                <li key={item.id} className="text-muted-foreground text-xs break-words">
                  <span className="text-foreground font-medium">
                    {item.status === "accepted" ? "Accepted" : "Rejected"}
                  </span>{" "}
                  {item.kind === "add"
                    ? `add "${item.after ?? ""}"`
                    : item.kind === "remove"
                      ? `remove "${item.before ?? ""}"`
                      : `"${item.before ?? ""}" → "${item.after ?? ""}"`}
                  {item.decidedAt ? ` · ${dayjs(item.decidedAt).fromNow()}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </>
  );
}
