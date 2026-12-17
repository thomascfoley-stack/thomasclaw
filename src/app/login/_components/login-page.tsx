"use client";

import { useState } from "react";
import Link from "next/link";
import { TrustClawBrand } from "~/app/_components/trustclaw-brand";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { authClient } from "~/clients/auth/react";
import {
  connectingProvider,
  isLostSignIn,
  isSpaceInvitePath,
  safeNextPath,
} from "~/lib/login-redirect";
import { showErrorToast } from "~/components/core/toast-notifications";
import {
  USERNAME_HINT,
  USERNAME_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  validateUsername,
} from "~/lib/username";
import { VercelIcon } from "./vercel-icon";

interface LoginPageProps {
  firstTime?: boolean;
  googleEnabled?: boolean;
  // "Sign in with Vercel" (SSO_VERCEL_CLIENT_ID / SSO_VERCEL_CLIENT_SECRET).
  vercelEnabled?: boolean;
  // AUTH_SSO_ONLY: password sign-in and sign-up are off; only SSO buttons.
  ssoOnly?: boolean;
  // AUTH_SSO_ONLY or AUTH_DOMAIN_LOCK: the Register tab is hidden.
  passwordSignUpDisabled?: boolean;
  // "@a.com, @b.com" when ALLOWED_EMAIL_DOMAINS gates sign-in.
  allowedDomainsLabel?: string;
  // When false (SIGNUP_RESTRICTED), the invite-code field is shown. Open by default.
  signupOpen?: boolean;
  // Which tab opens first. The landing "Get started" CTAs deep-link with
  // ?tab=register so a new visitor lands on the sign-up form, not login.
  defaultTab?: "login" | "register";
  // better-auth error code from ?error=<code>, set when errorCallbackURL
  // bounces a refused OAuth sign-in back to /login.
  errorCode?: string;
  // The server's own sign-up gate message (actual allowed domains, invite
  // code availability) - shown when errorCode indicates a refused sign-up.
  restrictionMessage?: string;
  // Deep link (from ?next=) to return to after sign-in. Sanitized before use.
  next?: string;
}

function authErrorMessage(
  code: string,
  restrictionMessage?: string,
  allowedDomainsLabel?: string,
  // What can be connected in Settings after signing in with a password.
  connectable?: string,
): React.ReactNode {
  const normalized = code.trim().toLowerCase();
  if (isLostSignIn(normalized)) {
    return "That took too long or was started twice. Try again.";
  }
  // "unable_to_create_user" is what better-auth emits when the signup gate
  // (user.create.before hook) rejects an OAuth sign-up.
  if (
    normalized.includes("signup") ||
    normalized === "unable_to_create_user"
  ) {
    return `Sign-in was refused. ${
      restrictionMessage ?? "Sign-up is restricted on this instance."
    }`;
  }
  // Google vouched for an address that already has a password account.
  if (normalized === "unable_to_link_account" && connectable) {
    return (
      <>
        That email already has an account with a username and password. Sign in
        with those, then connect {connectable} in Settings, under Account. If
        you didn&apos;t make that account, write to the contact on the{" "}
        <Link href="/privacy" className="underline underline-offset-4">
          privacy page
        </Link>
        .
      </>
    );
  }
  // Under the domain lock this is an account outside the company, as below.
  if (normalized === "unverified_email" && connectable) {
    return "That account's email isn't confirmed yet, so it can't be used here. Confirm it there, then try again.";
  }
  // The sign-in gate (session hook), the domain lock (unverified Google
  // account, blocked link) and SSO-only all land here from the OAuth callback.
  if (
    allowedDomainsLabel &&
    (normalized.includes("domain") ||
      normalized.includes("sso") ||
      normalized.includes("restricted") ||
      normalized.includes("unverified") ||
      normalized === "unable_to_create_session" ||
      normalized === "unable_to_link_account")
  ) {
    return `Sign-in is limited to ${allowedDomainsLabel} accounts.`;
  }
  return `Sign-in was refused: ${normalized.replace(/_/g, " ")}.`;
}

// A rejected field arrives as "[body.email] Invalid email address".
function plainAuthMessage(message: string | undefined): string | undefined {
  return message?.replace(/\[body[^\]]*\]\s*/g, "");
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84z" />
      <path fill="#EA4335" d="M12 4.75c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.46 14.97.5 12 .5A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 4.75 12 4.75z" />
    </svg>
  );
}

// A real page load, not router.push: the router and the data cache still hold
// what this tab showed before, signed out or as somebody else. Replaces the
// sign-in page, so Back doesn't return to it. Never leaves this site: browsers
// read a path like "/\evil.com" as another host.
function openSignedIn(destination: string) {
  const { origin } = window.location;
  const url = new URL(destination, origin);
  window.location.replace(url.origin === origin ? url.href : "/dashboard");
}

export function LoginPage({
  firstTime = false,
  googleEnabled = false,
  vercelEnabled = false,
  ssoOnly = false,
  passwordSignUpDisabled = false,
  allowedDomainsLabel,
  signupOpen = true,
  defaultTab,
  errorCode,
  restrictionMessage,
  next,
}: LoginPageProps) {
  const [pending, setPending] = useState(false);
  // Where sign-in lands: the (sanitized) deep link, or the dashboard.
  const destination = safeNextPath(next);
  const connecting = ssoOnly ? null : connectingProvider(next);
  // Pressed here it wouldn't connect, but make another empty account.
  const googleButton = googleEnabled && connecting !== "google";
  const vercelButton = vercelEnabled && connecting !== "vercel";

  const handleSocial = async (provider: "google" | "vercel") => {
    const label = provider === "google" ? "Google" : "Vercel";
    setPending(true);
    try {
      const result = await authClient.signIn.social({
        provider,
        callbackURL: destination,
        // Gate-rejected OAuth users land back here (with ?error=<code>)
        // instead of better-auth's bare error page. Keep the deep link so a
        // retry still lands where the user was headed.
        errorCallbackURL: next
          ? `/login?next=${encodeURIComponent(next)}`
          : "/login",
      });
      if (result.error) {
        showErrorToast(result.error.message ?? `${label} sign-in failed - try again`);
        setPending(false);
        return;
      }
      // Success resolves with the provider redirect URL and the browser is
      // about to navigate away - stay pending (see handleLogin).
    } catch {
      showErrorToast(`${label} sign-in failed - try again`);
      setPending(false);
    }
  };

  // Login form state
  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  // Register form state
  const [regEmail, setRegEmail] = useState("");
  const [regUsername, setRegUsername] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regName, setRegName] = useState("");
  const [regInviteCode, setRegInviteCode] = useState("");

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPending(true);
    try {
      const result = await authClient.signIn.username({
        // A phone's keyboard adds a space after a suggested word.
        username: loginUsername.trim(),
        password: loginPassword,
      });
      if (result.error) {
        showErrorToast(result.error.message ?? "Failed to sign in");
        setPending(false);
        return;
      }
      // Keep the button in its pending state through the redirect - resetting
      // it here flips it back to "Sign in" while the dashboard is still
      // loading, which reads as a failed submit and invites a double-click.
      openSignedIn(destination);
    } catch {
      showErrorToast("Couldn't reach the server - check your connection and try again.");
      setPending(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate the username up front so the user gets a specific message
    // instead of a round-trip "Username is invalid" from the server.
    const username = regUsername.trim();
    const usernameError = validateUsername(username);
    if (usernameError) {
      showErrorToast(usernameError);
      return;
    }

    setPending(true);
    try {
      const result = await authClient.signUp.email(
        {
          email: regEmail,
          password: regPassword,
          username,
          name: regName,
        },
        {
          // Sent as x-invite-code; the server's sign-up gate accepts a valid
          // code in place of an allowed email.
          headers: regInviteCode.trim()
            ? { "x-invite-code": regInviteCode.trim() }
            : undefined,
        },
      );
      if (result.error) {
        showErrorToast(
          plainAuthMessage(result.error.message) ?? "Failed to create account",
        );
        setPending(false);
        return;
      }
      // Stay pending through the redirect (see handleLogin).
      openSignedIn(destination);
    } catch {
      showErrorToast("Couldn't reach the server - check your connection and try again.");
      setPending(false);
    }
  };

  const hasSso = googleButton || vercelButton;

  const loginForm = (
    <form className="space-y-4" onSubmit={handleLogin}>
      <div className="space-y-2">
        <Label htmlFor="login-username">Username</Label>
        <Input
          id="login-username"
          type="text"
          autoCapitalize="none"
          autoComplete="username"
          required
          value={loginUsername}
          onChange={(e) => setLoginUsername(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="login-password">Password</Label>
        <Input
          id="login-password"
          type="password"
          autoComplete="current-password"
          required
          value={loginPassword}
          onChange={(e) => setLoginPassword(e.target.value)}
        />
      </div>
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Signing in..." : "Sign in"}
      </Button>
    </form>
  );

  return (
    <div className="bg-background relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      <div
        className="ambient-glow pointer-events-none absolute inset-0"
        aria-hidden
      />
      <div className="relative mx-auto w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <TrustClawBrand size="lg" logoLink="/" />
        </div>

        {errorCode && (
          <div className="bg-destructive/10 text-destructive mb-4 rounded-xl px-4 py-3 text-sm">
            {authErrorMessage(
              errorCode,
              restrictionMessage,
              allowedDomainsLabel,
              passwordSignUpDisabled
                ? undefined
                : googleEnabled
                  ? "Google"
                  : "Vercel",
            )}
          </div>
        )}

        {connecting && (
          <p className="mb-4 text-center text-sm">
            Sign in with your username and password, then connect{" "}
            {connecting === "google" ? "Google" : "Vercel"} in Settings.
          </p>
        )}

        {isSpaceInvitePath(next) && (
          <p className="mb-4 text-center text-sm">
            {passwordSignUpDisabled
              ? "You're invited to a shared space. Sign in to join it."
              : "You're invited to a shared space. Create an account, or sign in if you have one, to join it."}
          </p>
        )}

        <div className="glass elevated rounded-2xl p-6 sm:p-7">
          {hasSso && (
            <div className="space-y-2">
              {googleButton && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full gap-2 rounded-xl"
                  onClick={() => void handleSocial("google")}
                  disabled={pending}
                >
                  <GoogleIcon />
                  Continue with Google
                </Button>
              )}
              {vercelButton && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full gap-2 rounded-xl"
                  onClick={() => void handleSocial("vercel")}
                  disabled={pending}
                >
                  <VercelIcon />
                  Continue with Vercel
                </Button>
              )}
            </div>
          )}
          {hasSso && !ssoOnly && (
            <div className="text-muted-foreground my-4 flex items-center gap-3 text-xs">
              <span className="bg-border h-px flex-1" />
              or
              <span className="bg-border h-px flex-1" />
            </div>
          )}
          {ssoOnly ? null : passwordSignUpDisabled ? (
            loginForm
          ) : (
            <Tabs defaultValue={defaultTab ?? (firstTime ? "register" : "login")}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="login">Login</TabsTrigger>
                <TabsTrigger value="register">Register</TabsTrigger>
              </TabsList>

              <TabsContent value="login" className="mt-4">
                {loginForm}
              </TabsContent>

              <TabsContent value="register" className="mt-4">
                <form className="space-y-4" onSubmit={handleRegister}>
                  <div className="space-y-2">
                    <Label htmlFor="reg-name">Name</Label>
                    <Input
                      id="reg-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="reg-email">Email</Label>
                    <Input
                      id="reg-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="reg-username">Username</Label>
                    <Input
                      id="reg-username"
                      type="text"
                      autoCapitalize="none"
                      autoComplete="username"
                      required
                      minLength={USERNAME_MIN_LENGTH}
                      maxLength={USERNAME_MAX_LENGTH}
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                    />
                    <p className="text-muted-foreground text-xs">
                      {USERNAME_HINT}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="reg-password">Password</Label>
                    <Input
                      id="reg-password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                    />
                  </div>
                  {!signupOpen && (
                    <div className="space-y-2">
                      <Label htmlFor="reg-invite">
                        Invite code{" "}
                        <span className="text-muted-foreground font-normal">
                          (if you have one)
                        </span>
                      </Label>
                      <Input
                        id="reg-invite"
                        type="text"
                        autoComplete="off"
                        value={regInviteCode}
                        onChange={(e) => setRegInviteCode(e.target.value)}
                      />
                    </div>
                  )}
                  <Button type="submit" className="w-full" disabled={pending}>
                    {pending ? "Creating account..." : "Create account"}
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </div>
    </div>
  );
}
