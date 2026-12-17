"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, LogIn } from "lucide-react";
import { authClient } from "~/clients/auth/react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  showErrorToast,
  showSuccessToast,
} from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import { isLostSignIn } from "~/lib/login-redirect";
import { settingsHref } from "./settings-tabs";
import { SignInSettingsSkeleton } from "./sign-in-settings.skeleton";

type Ways = RouterOutputs["trustclaw"]["getSignInWays"];
type Provider = Ways["providers"][number];
type Account = Provider["accounts"][number];

// What Better Auth calls it when connecting didn't work.
function connectError(code: string, label: string, domains: string): string {
  if (isLostSignIn(code)) {
    return "That took too long or was started twice. Try again.";
  }
  switch (code) {
    case "access_denied":
      return `You stopped at ${label}, so nothing changed.`;
    case "account_already_linked_to_different_user":
      return `That ${label} account already opens another Claw account. If you don't need anything in that one, sign out and choose ${label} on the sign-in page. Delete its agent in Settings, under Account, if it has one, then choose "Already use Claw with a password?" in its setup.`;
    case "unable_to_link_account":
      return domains
        ? `${label} wasn't connected. It takes a confirmed ${domains} address, and you have to stay signed in here on the way.`
        : `${label} wasn't connected. Either you signed out on the way, or ${label} hasn't confirmed that the email is yours.`;
    default:
      return `${label} didn't answer as it should. Try again in a few minutes.`;
  }
}

// The sign-in page knows an account that isn't connected by its address alone.
function afterDisconnecting(ways: Ways, label: string, { email }: Account) {
  const signIn = ways.username
    ? "You'll sign in with your username and password."
    : "You'll sign in with the other account shown here.";
  if (email === ways.email) {
    return `${signIn} Choosing ${label} on the sign-in page connects it again.`;
  }
  const again = `${signIn} To use ${email ?? label} again, connect it here.`;
  return email
    ? `${again} Choosing it on the sign-in page won't open this account, but can start a new one.`
    : again;
}

export function SignInSettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, error, refetch } =
    trpc.trustclaw.getSignInWays.useQuery();
  const [busy, setBusy] = useState<Provider["id"] | null>(null);

  // Connecting comes back here with ?connected=<provider>, or with
  // ?connect=<provider>&error=<code> when it didn't work. Without an error
  // that one only sends somebody here to connect it.
  const params = useSearchParams();
  const connected = params.get("connected");
  const tried = data?.providers.find(
    (p) => p.id === (connected ?? params.get("connect")),
  );
  const errorCode = params.get("error");
  const cameBack = !!tried || !!errorCode;
  const card = useRef<HTMLDivElement>(null);
  // On a phone this section starts below what fits on the screen.
  useEffect(() => {
    if (cameBack) card.current?.scrollIntoView({ block: "nearest" });
  }, [cameBack]);

  const connect = async ({ id, label }: Provider) => {
    setBusy(id);
    const back = settingsHref("account");
    const result = await authClient
      .linkSocial({
        provider: id,
        callbackURL: `${back}&connected=${id}`,
        errorCallbackURL: `${back}&connect=${id}`,
      })
      .catch(() => null);
    // It worked: the browser is on its way there, so stay busy.
    if (result && !result.error) return;
    showErrorToast(`Couldn't open ${label}. Reload the page and try again.`);
    setBusy(null);
  };

  const disconnect = async ({ id, label }: Provider, account: Account) => {
    setBusy(id);
    const result = await authClient
      .unlinkAccount({ providerId: id, accountId: account.id })
      .catch(() => null);
    if (result && !result.error) {
      await utils.trustclaw.getSignInWays.invalidate();
      showSuccessToast(`${label} disconnected`);
    } else {
      showErrorToast(
        result?.error?.message ?? `Couldn't disconnect ${label}. Try again.`,
      );
    }
    setBusy(null);
  };

  return (
    <Card ref={card}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogIn className="h-4 w-4" />
          Sign-in
        </CardTitle>
        <CardDescription>How you get into Claw.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <ErrorDisplay
            message="Failed to load how you sign in"
            retryText="Try again"
            onRetry={() => void refetch()}
          />
        )}
        {!error && isLoading && <SignInSettingsSkeleton />}
        {data && errorCode && (
          <p
            role="alert"
            className="bg-destructive/10 text-destructive rounded-md px-3 py-2 text-sm"
          >
            {connectError(
              errorCode,
              tried?.label ?? "Google",
              data.allowedDomains,
            )}
          </p>
        )}
        {!errorCode && connected && !!tried?.accounts.length && (
          <p role="status" className="text-sm">
            {tried.label} is connected. You can sign in with it from now on.
          </p>
        )}
        {data?.username && (
          <div className="bg-muted/30 flex min-w-0 items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
            <span className="shrink-0 font-medium">Password</span>
            <span className="text-muted-foreground truncate">
              username {data.username}
            </span>
          </div>
        )}
        {data?.providers.map((provider) =>
          provider.accounts.length > 0 ? (
            <div key={provider.id} className="space-y-2">
              {provider.accounts.map((account) => (
                <div
                  key={account.id}
                  className="bg-muted/30 flex items-center justify-between gap-2 rounded-md border px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2 text-sm">
                    <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
                    <span className="shrink-0 font-medium">
                      {provider.label}
                    </span>
                    <span className="text-muted-foreground break-all">
                      {account.email}
                    </span>
                  </div>
                  {account.canDisconnect && (
                    <AlertDialog
                      title={`Disconnect ${provider.label}?`}
                      description={afterDisconnecting(
                        data,
                        provider.label,
                        account,
                      )}
                      confirmLabel="Disconnect"
                      onConfirm={() => disconnect(provider, account)}
                      isPending={busy === provider.id}
                      trigger={
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy !== null}
                        >
                          Disconnect
                        </Button>
                      }
                    />
                  )}
                </div>
              ))}
              {provider.accounts.some((account) => !account.canDisconnect) && (
                <p className="text-muted-foreground text-xs">
                  You can&apos;t sign in with a password, so this stays
                  connected.
                </p>
              )}
            </div>
          ) : (
            <div
              key={provider.id}
              className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-muted-foreground text-sm">
                Sign in with {provider.label} too.{" "}
                {data.allowedDomains
                  ? `It takes an account on ${data.allowedDomains}.`
                  : `Any ${provider.label} account will do, whatever its email.`}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="h-11 shrink-0 sm:h-9"
                disabled={busy !== null}
                onClick={() => void connect(provider)}
              >
                {busy === provider.id && <Spinner className="mr-2" />}
                Connect {provider.label}
              </Button>
            </div>
          ),
        )}
      </CardContent>
    </Card>
  );
}
