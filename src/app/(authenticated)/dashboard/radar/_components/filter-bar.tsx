"use client";

import { Info, X } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import {
  ICP_FIT_THRESHOLD,
  RADAR_WINDOW_LABELS,
  TRIAGE_BAND_LABELS,
} from "~/server/radar/config";
import {
  RADAR_WINDOWS,
  TRIAGE_BANDS,
  type RadarWindow,
} from "~/server/radar/types";
import { parseRadarWindow, type RadarParams } from "./radar-format";
import { useCompetitorName } from "./use-competitor-name";

// The filter bar (docs/radar-redesign-plan.md 5.4): the window as a Select
// with its anchor named, the ICP switch, the band chips and the competitor
// chip. One scrollable row on phones.
const ALL_CATEGORIES = "all";

export function windowAnchorText(
  window: RadarWindow,
  asOfLabel: string | null,
): string | null {
  if (window === "all") return "Across every scan";
  if (!asOfLabel) return null;
  return window === "scan"
    ? `What the ${asOfLabel} scan found`
    : `Counted back from the ${asOfLabel} scan`;
}

export function FilterBar({
  params,
  update,
  asOfLabel,
  showBand,
}: {
  params: RadarParams;
  update: (patch: Partial<RadarParams>) => void;
  asOfLabel: string | null;
  showBand: boolean;
}) {
  const anchor = windowAnchorText(params.window, asOfLabel);
  const competitorName = useCompetitorName(params.competitorSlug);
  const { data: categoryData } = trpc.radar.getCategories.useQuery();
  const categories = categoryData?.categories ?? [];

  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:overflow-visible sm:px-0">
      <div className="flex min-w-max items-center gap-3 sm:min-w-0 sm:flex-wrap">
        <div className="flex items-center gap-2">
          <Select
            value={params.window}
            onValueChange={(v) => update({ window: parseRadarWindow(v) })}
          >
            <SelectTrigger
              className="h-11 w-36 sm:h-9"
              aria-label="Time window"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RADAR_WINDOWS.map((w) => (
                <SelectItem key={w} value={w}>
                  <span className="flex flex-col">
                    <span>{RADAR_WINDOW_LABELS[w].button}</span>
                    <span className="text-muted-foreground text-xs">
                      {RADAR_WINDOW_LABELS[w].hint}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {anchor && (
            <span className="text-muted-foreground hidden text-xs lg:inline">
              {anchor}
            </span>
          )}
        </div>

        <div className="flex h-11 items-center gap-2 sm:h-9">
          <Switch
            id="radar-icp-only"
            checked={params.icpOnly}
            onCheckedChange={(icpOnly) => update({ icpOnly })}
          />
          <Label htmlFor="radar-icp-only" className="text-sm whitespace-nowrap">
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

        {showBand && (
          <div
            className="flex items-center gap-1.5"
            role="group"
            aria-label="Band"
          >
            {TRIAGE_BANDS.map((b) => {
              const pressed = params.band === b;
              return (
                <Badge
                  key={b}
                  asChild
                  variant={pressed ? "default" : "outline"}
                  className="h-8 cursor-pointer px-3 sm:h-7"
                >
                  <button
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => update({ band: pressed ? null : b })}
                  >
                    {TRIAGE_BAND_LABELS[b]}
                  </button>
                </Badge>
              );
            })}
          </div>
        )}

        {(categories.length > 0 || params.categorySlug) && (
          <Select
            value={params.categorySlug ?? ALL_CATEGORIES}
            onValueChange={(v) =>
              update({ categorySlug: v === ALL_CATEGORIES ? null : v })
            }
          >
            <SelectTrigger
              className="h-11 w-44 sm:h-9"
              aria-label="Competitor category"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_CATEGORIES}>All categories</SelectItem>
              {categories.map((c) => (
                <SelectItem key={c.id} value={c.slug}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {params.competitorSlug && (
          <Badge
            asChild
            variant="secondary"
            className={cn("h-8 max-w-full gap-1.5 px-3 sm:h-7")}
          >
            <button
              type="button"
              onClick={() => update({ competitorSlug: null })}
              aria-label={`Clear the ${competitorName ?? params.competitorSlug} filter`}
            >
              <span className="truncate">
                {competitorName ?? params.competitorSlug}
              </span>
              <X aria-hidden="true" />
            </button>
          </Badge>
        )}
      </div>
      {anchor && (
        <p className="text-muted-foreground mt-1 text-xs lg:hidden">{anchor}</p>
      )}
    </div>
  );
}
