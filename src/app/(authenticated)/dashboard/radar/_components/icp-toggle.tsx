"use client";

import { Info } from "lucide-react";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { ICP_FIT_THRESHOLD } from "~/server/radar/config";

export function IcpToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Switch
        id="radar-icp-only"
        checked={checked}
        onCheckedChange={onChange}
      />
      <Label htmlFor="radar-icp-only" className="text-sm">
        ICP fit only
      </Label>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground inline-flex size-8 items-center justify-center rounded-md"
            aria-label="What ICP fit only means"
          >
            <Info className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          {`Companies with ICP fit ${ICP_FIT_THRESHOLD}+, or (no score yet) where a US technical buyer was engaged`}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
