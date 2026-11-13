import { connectCodexWithPairingCode } from "~/server/harness/connect-codex";
import { MAX_CODEX_AUTH_BYTES } from "~/server/harness/codex-auth";
import { bearerPairingCode } from "~/server/harness/pairing";

// Where the connect command from Settings delivers a Codex sign-in. The
// single-use pairing code in the bearer header names the account; there is
// no session here because the caller is a terminal. Answers in plain text
// because a person reads it in that terminal.
function text(body: string, status: number) {
  return new Response(`${body}\n`, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_CODEX_AUTH_BYTES) {
    return text("That file is too large to be a Codex sign-in.", 413);
  }
  const result = await connectCodexWithPairingCode({
    code: bearerPairingCode(request.headers.get("authorization")),
    body: await request.text(),
    now: new Date(),
  });
  if (!result.ok) return text(result.error, result.status);
  return text(
    `Codex connected${result.account ? ` as ${result.account}` : ""}. Go back to HydraSpace.`,
    200,
  );
}
