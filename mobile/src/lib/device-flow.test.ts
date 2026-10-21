import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  decidePoll,
  formatUserCode,
  deviceCodeResponse,
  verificationUrl,
} from "./device-flow.ts";

test("a 200 with a token signs in", () => {
  assert.deepEqual(decidePoll(200, { access_token: "tok" }, 5000), {
    kind: "signed-in",
    token: "tok",
  });
});

test("a 200 without a token stops", () => {
  assert.equal(decidePoll(200, {}, 5000).kind, "stop");
});

test("pending keeps the interval, slow_down adds five seconds", () => {
  assert.deepEqual(decidePoll(400, { error: "authorization_pending" }, 5000), {
    kind: "wait",
    intervalMs: 5000,
  });
  assert.deepEqual(decidePoll(400, { error: "slow_down" }, 5000), {
    kind: "wait",
    intervalMs: 10000,
  });
});

test("expired, denied, invalid and unknown errors stop polling", () => {
  for (const error of [
    "expired_token",
    "access_denied",
    "invalid_grant",
    "server_error",
  ]) {
    assert.equal(decidePoll(400, { error }, 5000).kind, "stop");
  }
  assert.equal(decidePoll(500, "oops", 5000).kind, "stop");
});

test("parses a device code response and rejects partial ones", () => {
  const ok = {
    device_code: "d",
    user_code: "ABCDEFGH",
    verification_uri: "https://x/device",
    verification_uri_complete: "https://x/device?user_code=ABCDEFGH",
    expires_in: 1800,
    interval: 5,
  };
  assert.deepEqual(deviceCodeResponse.parse(ok), ok);
  assert.equal(
    deviceCodeResponse.safeParse({ ...ok, interval: "5" }).success,
    false,
  );
  assert.equal(deviceCodeResponse.safeParse(null).success, false);
});

test("formats the code and builds the approval URL on the app's server", () => {
  assert.equal(formatUserCode("abcdefgh"), "ABCD-EFGH");
  assert.equal(
    verificationUrl("https://srv.example", "ABCD EFGH"),
    "https://srv.example/device?user_code=ABCD%20EFGH",
  );
});
