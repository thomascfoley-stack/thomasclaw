"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { cn } from "~/lib/utils";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "~/components/ui/collapsible";
import type { WorkbenchToolResultData } from "./schema";

export type { WorkbenchToolResultData };

interface WorkbenchToolResultProps {
  data: WorkbenchToolResultData;
}

export function WorkbenchToolResult({ data }: WorkbenchToolResultProps) {
  const [codeOpen, setCodeOpen] = useState(true);
  const [outputOpen, setOutputOpen] = useState(false);

  const hasStep = data.currentStep ?? data.stepMetric;
  const hasOutput = !!data.stdout;
  const hasStderr = !!data.stderr;
  const hasError = !!data.error;
  const hasCode = !!data.code;

  const sections: string[] = [];
  if (hasStep) sections.push("step");
  if (data.thought) sections.push("thought");
  if (hasCode) sections.push("code");
  if (hasOutput || hasStderr || hasError) sections.push("output");

  const isLast = (section: string) =>
    sections.indexOf(section) === sections.length - 1;

  return (
    <div className="font-mono text-xs">
      <div className="border-border space-y-4 overflow-hidden border py-3 pr-3">
        {hasStep && (
          <div className="-ml-3 flex">
            <span className="text-muted-foreground w-6 shrink-0 text-center">
              {isLast("step") ? "└" : "├"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-2xs text-muted-foreground/60 mb-0.5">
                STEP
              </div>
              <div className="text-foreground/90 flex items-center gap-2 text-sm font-semibold">
                {data.currentStep && (
                  <span className="uppercase">
                    {data.currentStep.replace(/_/g, " ")}
                  </span>
                )}
                {data.stepMetric && (
                  <>
                    <span className="text-muted-foreground/60">•</span>
                    <span className="text-muted-foreground text-xs font-normal">
                      {data.stepMetric}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {data.thought && (
          <div className="-ml-3 flex">
            <span className="text-muted-foreground w-6 shrink-0 text-center">
              {isLast("thought") ? "└" : "├"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-2xs text-muted-foreground/60 mb-0.5">
                THOUGHT
              </div>
              <p className="text-2xs text-muted-foreground leading-relaxed">
                {data.thought}
              </p>
            </div>
          </div>
        )}

        {hasCode && (
          <div className="-ml-3 flex">
            <span className="text-muted-foreground w-6 shrink-0 text-center">
              {isLast("code") ? "└" : "├"}
            </span>
            <div className="min-w-0 flex-1">
              <Collapsible open={codeOpen} onOpenChange={setCodeOpen}>
                <CollapsibleTrigger asChild>
                  <button className="group text-2xs text-muted-foreground/60 duration-fast ease-out-quad hover:text-muted-foreground flex items-center gap-2 transition-colors">
                    <span className="duration-base ease-out-quad transition-transform group-data-[state=open]:rotate-90">
                      ▸
                    </span>
                    <span className="tracking-wider uppercase">
                      {data.type === "bash" ? "COMMAND" : "CODE"}
                    </span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <pre className="border-border text-2xs text-muted-foreground mt-1.5 max-h-60 overflow-auto rounded border p-3 leading-relaxed whitespace-pre-wrap">
                    {data.code}
                  </pre>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
        )}

        {(hasOutput || hasStderr || hasError) && (
          <div className="-ml-3 flex">
            <span className="text-muted-foreground w-6 shrink-0 text-center">
              └
            </span>
            <div className="min-w-0 flex-1">
              <Collapsible open={outputOpen} onOpenChange={setOutputOpen}>
                <CollapsibleTrigger asChild>
                  <button className="group text-2xs text-muted-foreground/60 duration-fast ease-out-quad hover:text-muted-foreground flex items-center gap-2 transition-colors">
                    <span className="duration-base ease-out-quad transition-transform group-data-[state=open]:rotate-90">
                      ▸
                    </span>
                    <span
                      className={cn(
                        "tracking-wider uppercase",
                        hasError || hasStderr
                          ? "text-destructive"
                          : "text-chart-2",
                      )}
                    >
                      Output
                    </span>
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="mt-1.5 space-y-3">
                    {hasOutput && (
                      <pre className="border-border text-2xs text-muted-foreground max-h-80 overflow-auto rounded border p-3 leading-relaxed whitespace-pre-wrap">
                        {data.stdout}
                      </pre>
                    )}

                    {hasStderr && (
                      <div>
                        <div className="text-2xs text-destructive mb-1 flex items-center gap-1.5 tracking-wider uppercase">
                          <span>!</span>
                          <span>Stderr</span>
                        </div>
                        <pre
                          className={cn(
                            "text-2xs max-h-40 overflow-auto rounded border p-3 leading-relaxed whitespace-pre-wrap",
                            "border-destructive/30 text-destructive/70",
                          )}
                        >
                          {data.stderr}
                        </pre>
                      </div>
                    )}

                    {hasError && (
                      <div>
                        <div className="text-2xs text-destructive mb-1 flex items-center gap-1.5 tracking-wider uppercase">
                          <X className="size-3" aria-hidden />
                          <span>Error</span>
                        </div>
                        <pre
                          className={cn(
                            "text-2xs max-h-40 overflow-auto rounded border p-3 leading-relaxed whitespace-pre-wrap",
                            "border-destructive/30 text-destructive/70",
                          )}
                        >
                          {data.error}
                        </pre>
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
