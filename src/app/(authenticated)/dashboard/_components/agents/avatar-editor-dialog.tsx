"use client";

import { useState, type DragEvent } from "react";
import { ImageUp, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "~/clients/trpc";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import type { AvatarMood } from "~/lib/live-avatar/pose";
import { DEFAULT_RIG, type AvatarRig } from "~/lib/live-avatar/rig";
import { cn } from "~/lib/utils";
import { AvatarRigOverlay } from "./avatar-rig-overlay";
import {
  addPart,
  canAdd,
  listParts,
  PART_COLOURS,
  partKey,
  removePart,
  renameSway,
  samePart,
  type RigPart,
} from "./avatar-rig-parts";
import { avatarSrc, readAvatarFile } from "./avatar-upload";
import { LiveAvatar } from "./live-avatar";

const MOODS: { mood: AvatarMood; label: string }[] = [
  { mood: "idle", label: "At rest" },
  { mood: "working", label: "Working" },
  { mood: "alert", label: "Needs you" },
];
const ADDABLE = [
  { kind: "eye", label: "Eye" },
  { kind: "mouth", label: "Mouth" },
  { kind: "nose", label: "Nose" },
  { kind: "sway", label: "Moving part" },
] as const;

interface AvatarEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The avatar to adjust. Left out, the dialog starts with an upload.
  avatar?: { id: string; name: string; rig: AvatarRig };
  onSaved: (id: string) => void;
}

// Turns a picture into a living avatar. The user uploads anyone or anything
// with a face; the face is found for them and marked on the picture, and
// they can drag any mark that landed wrong while the result plays beside it.
export function AvatarEditorDialog({
  open,
  onOpenChange,
  avatar,
  onSaved,
}: AvatarEditorDialogProps) {
  const utils = trpc.useUtils();
  const [upload, setUpload] = useState<string | null>(null);
  const [rig, setRig] = useState<AvatarRig>(avatar?.rig ?? DEFAULT_RIG);
  const [name, setName] = useState(avatar?.name ?? "");
  const [selected, setSelected] = useState<RigPart | null>(null);
  const [mood, setMood] = useState<AvatarMood>("idle");
  const [note, setNote] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const find = trpc.trustclaw.findAvatarFace.useMutation();
  const save = trpc.trustclaw.saveAvatar.useMutation({
    onSuccess: async ({ id }) => {
      await utils.trustclaw.getAvatars.invalidate();
      onSaved(id);
      onOpenChange(false);
    },
    onError: (error) => toast.error(error.message),
  });

  const src = avatar ? avatarSrc(avatar.id) : upload;
  const addable = canAdd(rig);

  async function pick(file: File | undefined) {
    if (!file) return;
    let picture: string;
    try {
      picture = await readAvatarFile(file);
    } catch {
      setNote("That picture couldn't be read. Try a PNG, JPEG or WebP.");
      return;
    }
    setUpload(picture);
    setNote(null);
    setName(
      (current) => current || file.name.replace(/\.[^.]+$/, "").slice(0, 40),
    );
    try {
      const face = await find.mutateAsync({ image: picture });
      setRig(face.rig);
      setNote(
        face.found
          ? "Found the face. If a shape looks off, drag it into place."
          : face.needsKey
            ? "Drag each shape onto the face. Add an AI key in Settings and I'll place them for you."
            : "I couldn't find the face. Drag each shape onto it.",
      );
    } catch {
      setNote("I couldn't look for the face. Drag each shape onto it.");
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    void pick(event.dataTransfer.files[0]);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{avatar ? "Adjust avatar" : "New avatar"}</DialogTitle>
          <DialogDescription>
            {src
              ? "Line the shapes up with the face, then save. Drag a shape to move it, or its dots to resize it."
              : "Upload a picture of anyone or anything with a face, and it comes to life."}
          </DialogDescription>
        </DialogHeader>

        {!src ? (
          <label
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={drop}
            className={cn(
              "flex min-h-64 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors",
              over ? "border-primary bg-primary/5" : "hover:bg-accent",
            )}
          >
            <ImageUp className="text-muted-foreground size-8" />
            <span className="text-sm font-medium">
              Drop a picture here, or choose one
            </span>
            <span className="text-muted-foreground text-sm">
              A person, a pet, a statue, a drawing.
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(event) => void pick(event.target.files?.[0])}
            />
            {note && <span className="text-destructive text-sm">{note}</span>}
          </label>
        ) : (
          <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_15rem]">
            <div className="space-y-2">
              <div className="bg-muted relative aspect-square w-full overflow-hidden rounded-xl">
                {/* eslint-disable-next-line @next/next/no-img-element -- a data URL or the user's own upload; nothing for the optimiser to do */}
                <img
                  src={src}
                  alt=""
                  draggable={false}
                  className="size-full object-cover"
                />
                {find.isPending ? (
                  <div className="bg-background/70 absolute inset-0 flex items-center justify-center gap-2 text-sm">
                    <Spinner /> Finding the face…
                  </div>
                ) : (
                  <AvatarRigOverlay
                    rig={rig}
                    selected={selected}
                    onSelect={setSelected}
                    onChange={setRig}
                  />
                )}
              </div>
              {note && <p className="text-muted-foreground text-sm">{note}</p>}
            </div>

            <div className="space-y-4">
              <div className="space-y-2 text-center">
                <p className="text-muted-foreground text-sm">Live preview</p>
                <div className="flex items-end justify-center gap-4">
                  <LiveAvatar src={src} rig={rig} size={128} mood={mood} />
                  <LiveAvatar src={src} rig={rig} size={40} mood={mood} />
                </div>
              </div>
              <div className="flex gap-1">
                {MOODS.map((item) => (
                  <Button
                    key={item.mood}
                    type="button"
                    size="sm"
                    variant={mood === item.mood ? "secondary" : "ghost"}
                    aria-pressed={mood === item.mood}
                    onClick={() => setMood(item.mood)}
                    className="flex-1 px-2"
                  >
                    {item.label}
                  </Button>
                ))}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="avatar-name">Name</Label>
                <Input
                  id="avatar-name"
                  value={name}
                  maxLength={40}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>

              <details className="group rounded-lg border px-3 py-2">
                <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm select-none">
                  More controls
                </summary>
                <div className="space-y-4 pt-3">
                  <div className="space-y-1.5">
                    <Label>Parts</Label>
                    <ul className="space-y-0.5">
                      {listParts(rig).map(({ part, label }) => (
                        <li
                          key={partKey(part)}
                          className={cn(
                            "flex items-center gap-2 rounded-md pr-1 pl-2",
                            samePart(part, selected) && "bg-accent",
                          )}
                        >
                          <span
                            className="size-2.5 shrink-0 rounded-full border border-black/40"
                            style={{ background: PART_COLOURS[part.kind] }}
                          />
                          {part.kind === "sway" ? (
                            <Input
                              value={label}
                              maxLength={24}
                              aria-label="Name of this moving part"
                              onFocus={() => setSelected(part)}
                              onChange={(event) =>
                                setRig(
                                  renameSway(
                                    rig,
                                    part.index,
                                    event.target.value,
                                  ),
                                )
                              }
                              className="h-8 flex-1 border-transparent bg-transparent px-1 shadow-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => setSelected(part)}
                              className="min-h-8 flex-1 px-1 text-left text-sm"
                            >
                              {label}
                            </button>
                          )}
                          {part.kind !== "head" && (
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label={`Remove ${label}`}
                              onClick={() => {
                                setRig(removePart(rig, part));
                                setSelected(null);
                              }}
                              className="size-7"
                            >
                              <X className="size-3.5" />
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap gap-1">
                      {ADDABLE.filter((item) => addable[item.kind]).map(
                        (item) => (
                          <Button
                            key={item.kind}
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const added = addPart(rig, item.kind);
                              if (!added) return;
                              setRig(added.rig);
                              setSelected(added.part);
                            }}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <Plus className="size-3" />
                            {item.label}
                          </Button>
                        ),
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="avatar-energy">Liveliness</Label>
                    <input
                      id="avatar-energy"
                      type="range"
                      min={0.3}
                      max={1.8}
                      step={0.1}
                      value={rig.energy}
                      onChange={(event) =>
                        setRig({ ...rig, energy: Number(event.target.value) })
                      }
                      className="accent-primary w-full"
                    />
                  </div>
                </div>
              </details>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!src || !name.trim() || find.isPending || save.isPending}
            onClick={() =>
              save.mutate({
                id: avatar?.id,
                name: name.trim(),
                image: avatar ? undefined : (upload ?? undefined),
                rig,
              })
            }
          >
            {save.isPending && <Spinner />}
            Save avatar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
