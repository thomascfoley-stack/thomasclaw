import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { LoginPage } from "./_components/login-page";
import { auth, loginGateConfig, signupRestrictionMessage } from "~/server/auth";
import { db } from "~/server/clients/db";
import { env } from "~/env";
import { isLostSignIn, isSpaceInvitePath, safeNextPath } from "~/lib/login-redirect";
import { ErrorDisplay } from "~/components/core/error-display";

type PageProps = {
  searchParams: Promise<{ tab?: string; error?: string; next?: string }>;
};

function opensRegister({ tab, next }: { tab?: string; next?: string }) {
  if (loginGateConfig().passwordSignUpDisabled) return false;
  return tab === "register" || (!tab && isSpaceInvitePath(next));
}

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const registering = opensRegister(await searchParams);
  return { title: registering ? "Create account" : "Sign in" };
}

export default async function Page({ searchParams }: PageProps) {
  const { tab, error, next } = await searchParams;
  const gate = loginGateConfig();
  const defaultTab = opensRegister({ tab, next }) ? "register" : undefined;
  let session;
  try {
    session = await auth.api.getSession({ headers: await headers() });
  } catch {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <ErrorDisplay
          message="We're having trouble reaching our servers. Please check your connection and try again."
          retryText="Refresh Page"
          onRetry="refresh"
        />
      </div>
    );
  }

  if (session) {
    // Signed in, so what got lost was "Connect Google" in Settings.
    redirect(
      isLostSignIn(error)
        ? `/dashboard/settings?tab=account&error=${error}`
        : safeNextPath(next),
    );
  }

  let firstTime = false;
  try {
    const userCount = await db.user.count();
    firstTime = userCount === 0;
  } catch {
    // Non-fatal: if we can't count users, default to login tab.
  }

  const signupOpen = env.SIGNUP_RESTRICTED !== "true";

  return (
    <LoginPage
      firstTime={firstTime && !gate.passwordSignUpDisabled}
      googleEnabled={gate.googleEnabled}
      vercelEnabled={gate.vercelEnabled}
      ssoOnly={gate.ssoOnly}
      passwordSignUpDisabled={gate.passwordSignUpDisabled}
      allowedDomainsLabel={gate.allowedDomainsLabel || undefined}
      signupOpen={signupOpen}
      defaultTab={defaultTab}
      errorCode={error}
      restrictionMessage={signupOpen ? undefined : signupRestrictionMessage()}
      next={next}
    />
  );
}
