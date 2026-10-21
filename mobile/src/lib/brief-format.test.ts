import { strict as assert } from "node:assert";
import { test } from "node:test";
import { meetingTimeLabel, openableSourceUrl } from "./brief-format.ts";

test("all-day meetings need no times", () => {
  assert.equal(
    meetingTimeLabel(
      { start: "2026-10-21", end: "2026-10-22", allDay: true },
      "UTC",
    ),
    "All day",
  );
});

test("timed meetings render in the brief's timezone", () => {
  const label = meetingTimeLabel(
    {
      start: "2026-10-21T16:00:00.000Z",
      end: "2026-10-21T16:30:00.000Z",
      allDay: false,
    },
    "America/Los_Angeles",
  );
  assert.match(label, /9:00/);
  assert.match(label, /9:30/);
});

test("only Gmail and Calendar https links open", () => {
  assert.equal(
    openableSourceUrl("https://mail.google.com/mail/u/?authuser=a#all/1"),
    "https://mail.google.com/mail/u/?authuser=a#all/1",
  );
  assert.equal(
    openableSourceUrl("https://calendar.google.com/event?eid=x"),
    "https://calendar.google.com/event?eid=x",
  );
  assert.equal(openableSourceUrl("https://evil.example/x"), null);
  assert.equal(openableSourceUrl("http://mail.google.com/x"), null);
  assert.equal(openableSourceUrl(null), null);
});
