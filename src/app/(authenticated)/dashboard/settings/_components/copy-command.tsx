"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "~/components/ui/button";
import { showErrorToast } from "~/components/core/toast-notifications";

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showErrorToast("Couldn't copy. Select the command and copy it by hand.");
    }
  };

  return (
    <div className="bg-muted/30 flex items-start gap-2 rounded-md border p-2">
      <code className="min-w-0 flex-1 px-1 py-1 font-mono text-xs break-all select-all">
        {command}
      </code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => void copy()}
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
