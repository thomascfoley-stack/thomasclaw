"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { ICP_FIT_THRESHOLD } from "~/server/radar/config";
import { IcpFitForm } from "./icp-fit-form";

export function IcpFitCell({
  companyId,
  companyName,
  icpFit,
  hasIcpBuyer,
}: {
  companyId: string;
  companyName: string;
  icpFit: number | null;
  hasIcpBuyer: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1.5 px-2 tabular-nums"
          aria-label={`Edit ICP fit for ${companyName}`}
        >
          <span
            className={
              icpFit !== null && icpFit >= ICP_FIT_THRESHOLD
                ? "text-primary font-semibold"
                : undefined
            }
          >
            {icpFit ?? "—"}
          </span>
          {hasIcpBuyer && (
            <Badge variant="outline" className="px-1.5">
              Buyer
            </Badge>
          )}
          <Pencil className="text-muted-foreground size-3" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64">
        <IcpFitForm
          companyId={companyId}
          companyName={companyName}
          icpFit={icpFit}
          onDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
