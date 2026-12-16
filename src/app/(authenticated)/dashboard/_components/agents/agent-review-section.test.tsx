// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const review = vi.hoisted(() => ({ weeklyReviewOn: false }));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getAgentReview: {
        useQuery: () => ({
          data: { ...review, latest: null, trend: [], proposals: [], decided: [] },
          isLoading: false,
          error: null,
        }),
      },
      getConversations: { useQuery: () => ({ data: undefined }) },
    },
  },
}));

import { AgentReviewSection } from "./agent-review-section";

afterEach(cleanup);

it("promises a scorecard only while the weekly review is on", () => {
  review.weeklyReviewOn = false;
  const { rerender } = render(
    <AgentReviewSection conversationId="conv_1" name="Ada" />,
  );
  expect(
    screen.getByText(
      "No scorecard yet. Turn on the weekly review under Team and Ada gets one every Friday.",
    ),
  ).toBeInTheDocument();

  review.weeklyReviewOn = true;
  rerender(<AgentReviewSection conversationId="conv_1" name="Ada" />);
  expect(screen.getByText(/Every Friday afternoon Ada/)).toBeInTheDocument();
});
