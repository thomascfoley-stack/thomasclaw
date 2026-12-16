import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ telegram: false }));
vi.mock("~/server/clients/telegram", () => ({
  isTelegramConfigured: () => mocks.telegram,
}));

const home = async () => {
  vi.resetModules();
  const { default: Page } = await import("./page");
  return renderToStaticMarkup(<Page />);
};

beforeEach(() => {
  mocks.telegram = false;
});

describe("home page", () => {
  it("offers Telegram only on a site that has the bot", async () => {
    expect(await home()).not.toContain("Telegram");
    mocks.telegram = true;
    const html = await home();
    expect(html).toContain("Message Claw from its Telegram bot");
    expect(html).toContain("scheduled tasks, and a Telegram bot");
  });

  // Whether the repository is public isn't for this page to say.
  it("doesn't say the code can be read, and links nowhere to it", async () => {
    const html = await home();
    expect(html).not.toContain("github.com");
    expect(html).not.toMatch(/public on|open.?source|codebase|the code/i);
  });

  it("says reading aloud needs the person's own key, and gives one tool count", async () => {
    const html = await home();
    expect(html).toContain("With your own Smallest.ai key it reads replies aloud");
    expect(new Set(html.match(/[\d,]+\+/g))).toEqual(new Set(["500+"]));
  });
});
