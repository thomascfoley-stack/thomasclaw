import { strict as assert } from "node:assert";
import { test } from "node:test";
import { notificationPath } from "./push-path.ts";

test("accepts the app's own paths", () => {
  assert.equal(notificationPath({ url: "/" }), "/");
  assert.equal(notificationPath({ url: "/brief" }), "/brief");
  assert.equal(notificationPath({ url: "/brief?from=push" }), "/brief");
});

test("rejects anything that could leave the app", () => {
  assert.equal(notificationPath({ url: "https://evil.example" }), null);
  assert.equal(notificationPath({ url: "//evil.example/brief" }), null);
  assert.equal(notificationPath({ url: "thomasclaw://brief" }), null);
  assert.equal(notificationPath({ url: "/unknown" }), null);
});

test("ignores payloads without a string url", () => {
  assert.equal(notificationPath(null), null);
  assert.equal(notificationPath({}), null);
  assert.equal(notificationPath({ url: 42 }), null);
  assert.equal(notificationPath("/brief"), null);
});
