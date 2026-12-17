"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { authClient } from "~/clients/auth/react";
import { trpc } from "~/clients/trpc";
import { AlertDialog } from "~/components/core/confirm-dialog";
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

export function SignOutElsewhere() {
  const [busy, setBusy] = useState(false);
  const disconnectApps = trpc.mcp.disconnectApps.useMutation();

  const signOut = async () => {
    setBusy(true);
    try {
      // First, so that none of them can approve an app again in between.
      const { error } = await authClient.revokeOtherSessions();
      if (error) throw new Error(error.message);
      await disconnectApps.mutateAsync();
      showSuccessToast("Signed out everywhere else");
    } catch {
      showErrorToast(
        "Couldn't sign out the others. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogOut className="h-4 w-4" />
          Other devices
        </CardTitle>
        <CardDescription>
          For a lost phone, or a computer you forgot to sign out of.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <AlertDialog
          title="Sign out everywhere else?"
          description="Every other browser and device has to sign in again. You stay signed in here. A Google or other account connected under Sign-in can still get in, so first disconnect any you don't know. Apps connected to your memory have to connect again. Agents you gave a pass keep it; revoke those in the Office."
          confirmLabel="Sign out the others"
          onConfirm={signOut}
          isPending={busy}
          trigger={
            <Button variant="outline" className="h-11 sm:h-9" disabled={busy}>
              Sign out everywhere else
            </Button>
          }
        />
      </CardContent>
    </Card>
  );
}
