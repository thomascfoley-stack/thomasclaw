import { strict as assert } from "node:assert";
import { test } from "node:test";
import { normalizeApiUrl } from "./api-url.ts";

test("keeps the https origin only", () => {
  assert.equal(
    normalizeApiUrl(" https://claw.example.com/dashboard/ "),
    "https://claw.example.com",
  );
  assert.equal(normalizeApiUrl("claw.example.com"), "https://claw.example.com");
});

test("allows plain http only on the local network", () => {
  assert.equal(
    normalizeApiUrl("http://192.168.1.20:3000"),
    "http://192.168.1.20:3000",
  );
  assert.equal(
    normalizeApiUrl("http://mac-mini.local:3000"),
    "http://mac-mini.local:3000",
  );
  assert.equal(normalizeApiUrl("http://claw.example.com"), null);
});

test("rejects other schemes, credentials and junk", () => {
  assert.equal(normalizeApiUrl("ftp://claw.example.com"), null);
  assert.equal(normalizeApiUrl("https://user:pw@claw.example.com"), null);
  assert.equal(normalizeApiUrl(""), null);
  assert.equal(normalizeApiUrl("https://"), null);
});
