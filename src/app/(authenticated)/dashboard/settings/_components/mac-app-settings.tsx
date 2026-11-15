"use client";

import { useState } from "react";
import { Check, CheckCircle2, Copy, Laptop } from "lucide-react";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { showErrorToast } from "~/components/core/toast-notifications";
import { useMacAppPlace } from "~/lib/use-mac-app-place";
import { settingsHref } from "./settings-tabs";

const SESSION_NOTE =
  "It stays signed in as long as you open it at least once every 30 days.";

// HydraSpace in the Mac Dock, through Safari's Add to Dock. Safari copies
// the site's cookies into the app when it is added, so adding it while
// signed in here is what makes it open signed in.
export function MacAppSettings() {
  const place = useMacAppPlace();
  const [copied, setCopied] = useState(false);

  if (place === null || place === "not_mac") return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${settingsHref("account", "mac-app")}`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showErrorToast("Couldn't copy. Copy the address from the address bar.");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Laptop className="h-4 w-4" />
          Mac app
        </CardTitle>
        <CardDescription>
          HydraSpace in your Dock, in its own window. It needs macOS Sonoma or
          later.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {place === "in_app" && (
          <>
            <p className="flex items-center gap-2">
              <CheckCircle2 className="text-chart-2 h-4 w-4 shrink-0" />
              You&apos;re using the HydraSpace app.
            </p>
            <p className="text-muted-foreground text-xs">
              {SESSION_NOTE} Signing out here doesn&apos;t sign you out of
              Safari, and signing out in Safari doesn&apos;t sign you out here.
            </p>
          </>
        )}

        {place === "safari_mac" && (
          <>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>
                Stay on this page. You&apos;re signed in, and Safari carries
                that into the app.
              </li>
              <li>
                Choose <span className="font-medium">File</span> &gt;{" "}
                <span className="font-medium">Add to Dock</span>, then{" "}
                <span className="font-medium">Add</span>.
              </li>
              <li>Open HydraSpace from the Dock. It opens signed in.</li>
            </ol>
            <p className="text-muted-foreground text-xs">{SESSION_NOTE}</p>
          </>
        )}

        {place === "other_browser_mac" && (
          <>
            <p>
              The Mac app is added from Safari. Open this page in Safari, sign
              in there, then choose <span className="font-medium">File</span>{" "}
              &gt; <span className="font-medium">Add to Dock</span>.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copyLink()}
            >
              {copied ? (
                <Check className="h-4 w-4" />
              ) : (
                <Copy className="h-4 w-4" />
              )}
              {copied ? "Copied" : "Copy link for Safari"}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
