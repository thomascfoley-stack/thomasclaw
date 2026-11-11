import { describe, expect, it } from "vitest";
import { wrapAgentMessage } from "~/server/api/routers/trustclaw/agent/agent-directory";
import { correctionTurns, isCorrection, isUserTurn } from "./corrections";

describe("isCorrection", () => {
  it.each([
    "No, I meant the Berlin office",
    "That's not what I asked for",
    "wrong file",
    "Actually, use the 2025 numbers",
    "You forgot the attachment",
    "I said Thursday",
    "please redo this with the new logo",
    "Close, but that's wrong on the dates",
    "hmm, try again",
  ])("counts %j", (text) => {
    expect(isCorrection(text)).toBe(true);
  });

  it.each([
    "No rush, whenever you can",
    "no problem, thanks!",
    "Great, now send it",
    "Can you also add the Q3 chart?",
    "Nothing else today",
    "",
  ])("ignores %j", (text) => {
    expect(isCorrection(text)).toBe(false);
  });
});

describe("isUserTurn", () => {
  it("drops scheduled prompts, automated runs and other agents' questions", () => {
    expect(isUserTurn("Draft the reply", "web")).toBe(true);
    expect(isUserTurn("Draft the reply", "telegram")).toBe(true);
    expect(isUserTurn("Draft the reply", "cron")).toBe(false);
    expect(isUserTurn("<scheduled-task>\nx\n</scheduled-task>", "web")).toBe(false);
    expect(isUserTurn(wrapAgentMessage("Max", "What did Acme say?"), "web")).toBe(false);
    expect(isUserTurn("   ", "web")).toBe(false);
  });
});

describe("correctionTurns", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 10, 10, 17, minute));
  it("only counts pushback that answers one of the agent's replies", () => {
    expect(
      correctionTurns([
        { role: "user", at: at(0), text: "No, start with the invoices", source: "web" },
        { role: "assistant", at: at(1), regenerated: false },
        { role: "user", at: at(3), text: "Wrong account", source: "web" },
        { role: "user", at: at(4), text: "No, the other one", source: "web" },
        { role: "assistant", at: at(5), regenerated: false },
        { role: "user", at: at(6), text: "Perfect", source: "web" },
      ]),
    ).toEqual(["Wrong account"]);
  });

  it("orders events by time first", () => {
    expect(
      correctionTurns([
        { role: "user", at: at(3), text: "That's wrong", source: "web" },
        { role: "assistant", at: at(1), regenerated: false },
      ]),
    ).toEqual(["That's wrong"]);
  });
});
