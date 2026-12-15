"use client";

import { useState } from "react";
import { PERSONALITY_AVATARS } from "~/app/_components/personality-avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { cn } from "~/lib/utils";
import {
  AGENT_COLOR_KEYS,
  AGENT_FACES,
  AGENT_OUTFITS,
  AGENT_PORTRAITS,
  AGENT_SHAPES,
  DEFAULT_AGENT_LOOK,
  formatAgentLook,
  parseAgentLook,
  toggleOutfit,
  type AgentColor,
} from "~/server/api/routers/trustclaw/agent/agent-identity";
import { AgentAvatar } from "./agent-avatar";
import { AgentLookYours } from "./agent-look-yours";

const SWATCH =
  "flex size-11 items-center justify-center rounded-xl border transition-colors md:size-10";
const picked = (on: boolean) =>
  on ? "border-primary bg-primary/10" : "hover:bg-accent border-transparent";

const CAST = [
  ...AGENT_PORTRAITS.map(({ key, label }) => ({
    value: formatAgentLook({ kind: "portrait", key }),
    label,
  })),
  ...AGENT_FACES.map(({ key, label }) => ({
    value: formatAgentLook({ kind: "face", key }),
    label,
  })),
];

interface AgentLookPickerProps {
  color: AgentColor;
  // The stored look string (see parseAgentLook).
  look: string;
  onColor: (color: AgentColor) => void;
  onLook: (look: string) => void;
}

// Choose an agent's character: one of the cast, a picture of the user's own
// brought to life, an owl to dress up, a simple coloured shape, or one of
// the app's avatar icons.
export function AgentLookPicker({
  color,
  look,
  onColor,
  onLook,
}: AgentLookPickerProps) {
  const parsed = parseAgentLook(look);
  // "My photo" can be open before any of the user's avatars is picked, which
  // no look can say; every other tab follows the look.
  const [yours, setYours] = useState(false);
  const tab = parsed.kind === "portrait" ? "face" : parsed.kind;
  const outfit = parsed.kind === "owl" ? parsed.outfit : [];

  const colors = (lookFor: string) => (
    <div className="flex flex-wrap gap-2">
      {AGENT_COLOR_KEYS.map((key) => (
        <button
          key={key}
          type="button"
          aria-label={`Colour: ${key}`}
          aria-pressed={color === key}
          onClick={() => onColor(key)}
          className={cn(SWATCH, picked(color === key))}
        >
          <AgentAvatar color={key} look={lookFor} size={28} seed={key} />
        </button>
      ))}
    </div>
  );

  return (
    <Tabs
      value={yours ? "custom" : tab}
      onValueChange={(kind) => {
        setYours(kind === "custom");
        if (kind === tab) return;
        if (kind === "face") onLook(DEFAULT_AGENT_LOOK);
        if (kind === "owl") onLook("");
        if (kind === "blob") onLook(formatAgentLook({ kind, shape: "blob" }));
        if (kind === "icon") {
          onLook(formatAgentLook({ kind, key: PERSONALITY_AVATARS[0].key }));
        }
      }}
      className="gap-3"
    >
      <TabsList className="w-full">
        <TabsTrigger value="face">Cast</TabsTrigger>
        <TabsTrigger value="custom">My photo</TabsTrigger>
        <TabsTrigger value="owl">Owl</TabsTrigger>
        <TabsTrigger value="blob">Shape</TabsTrigger>
        <TabsTrigger value="icon">Icon</TabsTrigger>
      </TabsList>

      <TabsContent value="face">
        <div className="border-border grid max-h-60 grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1 overflow-y-auto rounded-xl border p-1.5">
          {CAST.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={look === value}
              onClick={() => onLook(value)}
              className={cn(
                SWATCH,
                "size-13 md:size-13",
                picked(look === value),
              )}
            >
              <AgentAvatar color={color} look={value} size={36} seed={value} />
            </button>
          ))}
        </div>
      </TabsContent>

      <TabsContent value="custom">
        <AgentLookYours look={look} onLook={onLook} />
      </TabsContent>

      <TabsContent value="owl" className="space-y-3">
        {colors(look)}
        <div className="flex flex-wrap gap-1.5">
          {AGENT_OUTFITS.map((item) => {
            const on = outfit.includes(item.key);
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onLook(
                    formatAgentLook({
                      kind: "owl",
                      outfit: toggleOutfit(outfit, item.key),
                    }),
                  )
                }
                className={cn(
                  "min-h-11 rounded-full border px-3 text-sm transition-colors md:min-h-8",
                  on
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border text-muted-foreground hover:bg-accent",
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </TabsContent>

      <TabsContent value="blob" className="space-y-3">
        {colors(look)}
        <div className="flex flex-wrap gap-2">
          {AGENT_SHAPES.map((shape) => {
            const value = formatAgentLook({ kind: "blob", shape });
            return (
              <button
                key={shape}
                type="button"
                aria-label={`Shape: ${shape}`}
                aria-pressed={look === value}
                onClick={() => onLook(value)}
                className={cn(SWATCH, picked(look === value))}
              >
                <AgentAvatar
                  color={color}
                  look={value}
                  size={28}
                  seed={shape}
                />
              </button>
            );
          })}
        </div>
      </TabsContent>

      <TabsContent value="icon">
        <div className="border-border grid max-h-44 grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1 overflow-y-auto rounded-xl border p-1.5">
          {PERSONALITY_AVATARS.map((avatar) => {
            const value = formatAgentLook({ kind: "icon", key: avatar.key });
            return (
              <button
                key={avatar.key}
                type="button"
                aria-label={avatar.label}
                title={avatar.label}
                aria-pressed={look === value}
                onClick={() => onLook(value)}
                className={cn(SWATCH, "md:size-11", picked(look === value))}
              >
                <AgentAvatar color={color} look={value} size={30} mood="idle" />
              </button>
            );
          })}
        </div>
      </TabsContent>
    </Tabs>
  );
}
