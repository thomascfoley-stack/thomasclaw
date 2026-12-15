"use client";

import {
  BringToFront,
  Brush,
  Circle,
  Crop,
  Eraser,
  Lasso,
  Magnet,
  Plus,
  Spline,
  Trash2,
  Undo2,
  WandSparkles,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { cutOrder, type AvatarRig } from "~/lib/live-avatar/rig";
import {
  addPart,
  bringToFront,
  canAdd,
  clearOutline,
  colourOf,
  listParts,
  ovalOf,
  partKey,
  removePart,
  renameSway,
  samePart,
  type RigPart,
} from "./avatar-rig-parts";
import type { ShapeTool } from "./avatar-shape-brush";

// "shape" works on the marks themselves (AvatarRigOverlay).
export type RigTool = "shape" | ShapeTool;

const TOOLS = [
  {
    tool: "shape",
    label: "Shape",
    icon: Spline,
    hint: "Pull the edge anywhere to where you want it. Drag a corner for its size, the middle to move it. Zoom in for finer dots.",
  },
  {
    tool: "select",
    label: "Select",
    icon: WandSparkles,
    hint: "Brush over it roughly. The shape snaps to its real edges.",
  },
  {
    tool: "trace",
    label: "Trace",
    icon: Lasso,
    hint: "Draw around its edge in one go, for full control.",
  },
  {
    tool: "paint",
    label: "Paint",
    icon: Brush,
    hint: "Paint over anything the shape is missing.",
  },
  {
    tool: "erase",
    label: "Erase",
    icon: Eraser,
    hint: "Rub out anything that isn't part of it.",
  },
] as const;

const ADDABLE = [
  { kind: "eye", label: "Eye" },
  { kind: "mouth", label: "Mouth" },
  { kind: "nose", label: "Nose" },
  { kind: "hand", label: "Hand" },
  { kind: "sway", label: "Moving part" },
] as const;

interface AvatarRigToolsProps {
  rig: AvatarRig;
  selected: RigPart | null;
  tool: RigTool;
  brush: number;
  canUndo: boolean;
  // Shapes can't be fitted or renamed right now: that is already going on, or
  // the picture hasn't loaded.
  waiting: boolean;
  zoomed: boolean;
  onZoom: () => void;
  onFitAll: () => void;
  // Pulls the selected shape onto the edges under it.
  onFit: () => void;
  // Cuts the picture around the head. Only a new one can still be cut.
  onCrop?: () => void;
  onSelect: (part: RigPart | null) => void;
  onTool: (tool: RigTool) => void;
  onBrush: (brush: number) => void;
  onUndo: () => void;
  // `typing` changes need no step of their own to undo.
  onChange: (rig: AvatarRig, typing?: boolean) => void;
}

// What sits under an avatar's picture: every part to pick from, even one
// hidden behind another, and the tools that shape the one picked.
export function AvatarRigTools({
  rig,
  selected,
  tool,
  brush,
  canUndo,
  waiting,
  zoomed,
  onZoom,
  onFitAll,
  onFit,
  onCrop,
  onSelect,
  onTool,
  onBrush,
  onUndo,
  onChange,
}: AvatarRigToolsProps) {
  const addable = canAdd(rig);
  const oval = selected && ovalOf(rig, selected);
  const label = listParts(rig).find(({ part }) =>
    samePart(part, selected),
  )?.label;
  const cuts = cutOrder(rig);
  const canRaise =
    cuts.length > 1 &&
    cuts.some((part) => samePart(part, selected)) &&
    !samePart(cuts.at(-1) ?? null, selected);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <Button
          type="button"
          size="sm"
          aria-disabled={waiting}
          onClick={onFitAll}
          className="h-8 gap-1.5 px-2.5 aria-disabled:opacity-50"
        >
          <WandSparkles className="size-4" />
          Auto-fit
        </Button>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Undo"
          title="Undo"
          aria-disabled={!canUndo}
          onClick={onUndo}
          className="size-8 aria-disabled:opacity-50"
        >
          <Undo2 className="size-4" />
        </Button>
        <Button
          type="button"
          size="sm"
          variant={zoomed ? "secondary" : "outline"}
          aria-pressed={zoomed}
          aria-disabled={!zoomed && !oval}
          title="Zoom in on the part you picked"
          onClick={onZoom}
          className="h-8 gap-1.5 px-2.5 aria-disabled:opacity-50"
        >
          {zoomed ? (
            <ZoomOut className="size-4" />
          ) : (
            <ZoomIn className="size-4" />
          )}
          {zoomed ? "Zoom out" : "Zoom in"}
        </Button>
        {selected?.kind === "head" && onCrop && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-disabled={waiting}
            onClick={onCrop}
            className="h-8 gap-1.5 px-2.5 aria-disabled:opacity-50"
          >
            <Crop className="size-4" />
            Crop to head
          </Button>
        )}
        {listParts(rig).map(({ part, label }) => (
          <Button
            key={partKey(part)}
            type="button"
            size="sm"
            variant={samePart(part, selected) ? "secondary" : "outline"}
            aria-pressed={samePart(part, selected)}
            onClick={() => onSelect(part)}
            className="h-8 gap-1.5 px-2.5"
          >
            <span
              className="size-2.5 shrink-0 rounded-full border border-black/40"
              style={{ background: colourOf(rig, part) }}
            />
            {label || "Part"}
          </Button>
        ))}
        {ADDABLE.filter((item) => addable[item.kind]).map((item) => (
          <Button
            key={item.kind}
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Add ${item.label.toLowerCase()}`}
            onClick={() => {
              const added = addPart(rig, item.kind);
              if (!added) return;
              onChange(added.rig);
              onSelect(added.part);
              if (item.kind === "hand") onTool("select");
            }}
            className="text-muted-foreground h-8 gap-1 px-2"
          >
            <Plus className="size-3.5" />
            {item.label}
          </Button>
        ))}
      </div>

      {selected && oval && (
        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {TOOLS.map((item) => (
              <Button
                key={item.tool}
                type="button"
                size="sm"
                variant={tool === item.tool ? "default" : "outline"}
                aria-pressed={tool === item.tool}
                onClick={() => onTool(item.tool)}
                className="h-9 gap-1.5 px-3"
              >
                <item.icon className="size-4" />
                {item.label}
              </Button>
            ))}
          </div>

          <p className="text-muted-foreground text-sm">
            {TOOLS.find((item) => item.tool === tool)?.hint}
          </p>

          {(tool === "select" || tool === "paint" || tool === "erase") && (
            <label className="flex items-center gap-3 text-sm">
              Brush size
              <input
                type="range"
                min={0.01}
                max={0.12}
                step={0.005}
                value={brush}
                onChange={(event) => onBrush(Number(event.target.value))}
                className="accent-primary min-w-0 flex-1"
              />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {selected.kind === "sway" && (
              <Input
                value={label ?? ""}
                maxLength={24}
                readOnly={waiting}
                aria-label="Name of this moving part"
                onChange={(event) =>
                  onChange(
                    renameSway(rig, selected.index, event.target.value),
                    true,
                  )
                }
                className="h-8 w-32"
              />
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onFit}
              className="h-8 gap-1.5 px-2"
            >
              <Magnet className="size-4" />
              Snap to edges
            </Button>
            {canRaise && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(bringToFront(rig, selected))}
                className="h-8 gap-1.5 px-2"
              >
                <BringToFront className="size-4" />
                Bring to front
              </Button>
            )}
            {oval.outline && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(clearOutline(rig, selected))}
                className="h-8 gap-1.5 px-2"
              >
                <Circle className="size-4" />
                Back to an oval
              </Button>
            )}
            {selected.kind !== "head" && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  onChange(removePart(rig, selected));
                  onSelect(null);
                }}
                className="h-8 gap-1.5 px-2"
              >
                <Trash2 className="size-4" />
                Remove
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
