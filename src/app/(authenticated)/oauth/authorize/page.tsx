import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "~/env";
import { auth } from "~/server/auth";
import { companyName, isCompanyMember } from "~/server/company/access";
import { checkAuthorizeRequest } from "~/server/mcp/authorize-request";
import { authorizeRequestInput } from "~/server/mcp/authorize-request.schema";
import { originFromHeaders } from "~/server/mcp/oauth-policy";
import { knowledgeHere } from "~/server/mcp/tools/search-knowledge";
import { AuthorizeConsent } from "./_components/authorize-consent";
import { AuthorizeError } from "./_components/authorize-error";

export const metadata: Metadata = { title: "Allow access" };

type SearchParams = Record<string, string | string[] | undefined>;

function firstValues(params: SearchParams): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      Array.isArray(value) ? value[0] : value,
    ]),
  );
}

// The MCP connector's authorization endpoint and consent screen. An MCP
// client (claude.ai's custom connector) sends the user here; inside
// (authenticated), so a signed-out visitor signs in first and comes back with
// the request still in the URL. Approving issues the code (mcp.authorize).
export default async function OAuthAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const reqHeaders = await headers();
  const session = await auth.api.getSession({ headers: reqHeaders });
  if (!session) return null;

  const parsed = authorizeRequestInput.safeParse(
    firstValues(await searchParams),
  );
  if (!parsed.success) {
    return (
      <AuthorizeError message="This connection link is malformed. Start connecting again from the app." />
    );
  }
  const origin = originFromHeaders(reqHeaders) ?? env.NEXT_PUBLIC_APP_URL;
  const check = await checkAuthorizeRequest(parsed.data, origin);
  if (!check.ok) {
    if (check.redirect) redirect(check.redirect);
    return <AuthorizeError message={check.description} />;
  }

  return (
    <main className="flex min-h-dvh items-start justify-center p-4 pt-12 md:items-center md:pt-4">
      <AuthorizeConsent
        request={parsed.data}
        clientName={check.request.clientName}
        redirectHost={new URL(check.request.redirectUri).host}
        email={session.user.email}
        knowledge={knowledgeHere()}
        companyBrain={isCompanyMember(session.user) ? companyName() : null}
      />
    </main>
  );
}
