// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UserMessage } from "./user-message";

const message = (text: string) => ({
  id: "msg_1",
  role: "user" as const,
  parts: [{ type: "text" as const, text }],
});

afterEach(cleanup);

describe("UserMessage", () => {
  it("shows a scheduled task as one, not as something the user typed", () => {
    render(
      <UserMessage
        message={message("<scheduled-task>\nSend me the news\n</scheduled-task>")}
        onReuse={vi.fn()}
      />,
    );
    expect(screen.getByText("Scheduled task")).toBeInTheDocument();
    expect(screen.getByText("Send me the news")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("leaves the user's own messages as they are", () => {
    render(<UserMessage message={message("Good morning")} onReuse={vi.fn()} />);
    expect(screen.queryByText("Scheduled task")).toBeNull();
    expect(screen.getByRole("button", { name: /Edit/ })).toBeInTheDocument();
  });
});
