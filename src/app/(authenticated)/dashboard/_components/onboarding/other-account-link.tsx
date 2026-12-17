"use client";

import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
import { trpcToastOnError } from "~/components/core/toast-notifications";
import { loginPathWithNext } from "~/lib/login-redirect";
import { settingsHref } from "../../settings/_components/settings-tabs";
import { leaveSignedOut } from "../log-out";

interface OtherAccountLinkProps {
  // What made this empty account, and belongs on the one they already have.
  provider: "google" | "vercel";
}

export function OtherAccountLink({ provider }: OtherAccountLinkProps) {
  const label = provider === "google" ? "Google" : "Vercel";
  const remove = trpc.trustclaw.removeEmptyAccount.useMutation({
    onError: trpcToastOnError,
  });

  const leave = async () => {
    await remove.mutateAsync();
    // The session went with the account.
    leaveSignedOut(
      loginPathWithNext(`${settingsHref("account")}&connect=${provider}`),
    );
  };

  return (
    <div className="mt-6 text-center">
      <AlertDialog
        title="Go to your other account?"
        description={`This new account has no agent yet, so it's removed, with anything you typed here. Sign in with your username and password next, then connect ${label} in Settings, under Account.`}
        confirmLabel="Remove this account"
        onConfirm={leave}
        // Until the sign-in page replaces this one.
        isPending={remove.isPending || remove.isSuccess}
        trigger={
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground min-h-[44px] text-sm underline-offset-4 hover:underline"
          >
            Already use Claw with a password?
          </button>
        }
      />
    </div>
  );
}
