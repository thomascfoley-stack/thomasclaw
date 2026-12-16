import { env } from "~/env";
import { hydraDatabasesEnvelope } from "./hydradb-user-key.schema";

const DEFAULT_BASE_URL = "https://api.hydradb.com";
const TIMEOUT_MS = 10_000;

export type HydraUserKeyCheck =
  | { status: "ok"; databases: string[] }
  | { status: "rejected" }
  | { status: "unreachable" };

// Lists the databases a user's own HydraDB key can reach. Read-only, so it
// doubles as the key check before the key is stored.
export async function listHydraDatabasesForKey(
  apiKey: string,
): Promise<HydraUserKeyCheck> {
  const baseUrl = (env.HYDRADB_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${baseUrl}/databases`, {
      headers: { Authorization: `Bearer ${apiKey}`, "API-Version": "2" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { status: "unreachable" };
  }
  // Too busy or broken says nothing about the key.
  if (res.status === 429 || res.status >= 500) return { status: "unreachable" };
  if (!res.ok) return { status: "rejected" };

  let body: string;
  try {
    body = await res.text();
  } catch {
    return { status: "unreachable" };
  }
  let json: ReturnType<typeof hydraDatabasesEnvelope.safeParse>;
  try {
    json = hydraDatabasesEnvelope.safeParse(JSON.parse(body));
  } catch {
    return { status: "rejected" };
  }
  if (!json.success || json.data.success === false) {
    return { status: "rejected" };
  }
  return { status: "ok", databases: json.data.data?.databases ?? [] };
}
