import { describe, expect, it } from "vitest";
import { collectToolSlugs, isReadSlug } from "./tool-slugs";

describe("isReadSlug", () => {
  it("treats reads and a Gmail draft as reads", () => {
    for (const slug of [
      "GMAIL_FETCH_EMAILS",
      "GMAIL_CREATE_EMAIL_DRAFT",
      "GOOGLECALENDAR_EVENTS_LIST",
      "SLACK_FETCH_CONVERSATION_HISTORY",
      "GOOGLEDRIVE_FIND_FILE",
      "GOOGLEDRIVE_DOWNLOAD_FILE",
      "gmail_list_threads",
    ]) {
      expect(isReadSlug(slug), slug).toBe(true);
    }
  });

  it("treats sends, writes, deletes and anything unrecognised as writes", () => {
    for (const slug of [
      "GMAIL_SEND_EMAIL",
      "GMAIL_SEND_DRAFT",
      "GMAIL_REPLY_TO_THREAD",
      "GMAIL_DELETE_DRAFT",
      "GMAIL_MOVE_TO_TRASH",
      "SLACK_SEND_MESSAGE",
      "GOOGLECALENDAR_CREATE_EVENT",
      "GOOGLECALENDAR_UPDATE_EVENT",
      "GOOGLEDRIVE_UPLOAD_FILE",
      "GITHUB_CREATE_ISSUE",
      "STRIPE_CREATE_PAYMENT_LINK",
      "SOMETHING_UNUSUAL",
      "",
    ]) {
      expect(isReadSlug(slug), slug).toBe(false);
    }
  });
});

describe("collectToolSlugs", () => {
  it("finds slugs however the batch is nested", () => {
    const input = {
      thought: "read mail",
      tools: [
        { tool_slug: "GMAIL_FETCH_EMAILS", arguments: { query: "x" } },
        { toolSlug: "GMAIL_SEND_EMAIL", arguments: {} },
      ],
      nested: { deeper: { slug: "SLACK_SEND_MESSAGE" } },
    };
    expect(collectToolSlugs(input).sort()).toEqual([
      "GMAIL_FETCH_EMAILS",
      "GMAIL_SEND_EMAIL",
      "SLACK_SEND_MESSAGE",
    ]);
  });

  it("ignores slug-like values under other keys", () => {
    expect(
      collectToolSlugs({ arguments: { subject: "GMAIL_SEND_EMAIL" } }),
    ).toEqual([]);
  });
});
