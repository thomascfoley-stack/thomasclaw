"use client";

import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { ImageUp } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { trpcToastOnError } from "~/components/core/toast-notifications";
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
import { DEFAULT_RIG, fitRig, type AvatarRig } from "~/lib/live-avatar/rig";
import { cn } from "~/lib/utils";
import type { Picture } from "~/lib/live-avatar/snap";
import { findFace, type FoundFace } from "./avatar-find-face";
import { fitAll, fitPart, mergeFound, withoutStock } from "./avatar-fit";
import {
  followHead,
  headFrame,
  middleFrame,
  reframe,
  type Frame,
} from "./avatar-frame";
import { AvatarRigOverlay } from "./avatar-rig-overlay";
import {
  hasShapes,
  ovalOf,
  partAt,
  samePart,
  type RigPart,
} from "./avatar-rig-parts";
import { AvatarRigTools, type RigTool } from "./avatar-rig-tools";
import { AvatarShapeBrush } from "./avatar-shape-brush";
import {
  AVATAR_SIDE,
  avatarSrc,
  cutPhoto,
  readPhoto,
  savedAvatarImage,
  type Photo,
} from "./avatar-upload";
import { LiveAvatar } from "./live-avatar";
import { loadAvatarPixels } from "./live-avatar-pixels";
import { useRigHistory } from "./use-rig-history";

const MOODS: { mood: AvatarMood; label: string }[] = [
  { mood: "idle", label: "At rest" },
  { mood: "working", label: "Working" },
  { mood: "alert", label: "Needs you" },
];
const BODIES: { body: AvatarRig["body"]; label: string }[] = [
  { body: undefined, label: "Automatic" },
  { body: "own", label: "Its own" },
  { body: "legs", label: "Add legs" },
];
// How close the editor comes to a part: enough for it to fill much of the
// picture, whatever its size.
const zoomFor = (size: number) => Math.min(6, Math.max(1.3, 0.3 / size));

// How long the rig has to rest before the previews play it. Cutting its parts
// out takes too long to do at every step of a drag.
const REST = 150;

const fittedNote = (count: number) =>
  `Fitted ${count === 1 ? "one shape" : `${count} shapes`} to the picture.`;

const PLACE_HEAD =
  "Put the Head mark around the head, then press Crop to head.";

async function readPicture(src: string): Promise<Picture | null> {
  const pixels = await loadAvatarPixels(src, AVATAR_SIDE);
  return pixels && { pixels, side: AVATAR_SIDE };
}

interface AvatarEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The avatar to adjust. Left out, the dialog starts with an upload.
  avatar?: { id: string; name: string; rig: AvatarRig };
  onSaved: (id: string) => void;
}

// Turns a picture into a living avatar. The user uploads anyone or anything
// with a face; the face is found for them and marked on the picture, and
// each mark snaps to the edge of what it lies on. They can pull any that
// landed wrong into shape, or brush over or trace it, while the result plays
// beside it.
export function AvatarEditorDialog({
  open,
  onOpenChange,
  avatar,
  onSaved,
}: AvatarEditorDialogProps) {
  const utils = trpc.useUtils();
  const [upload, setUpload] = useState<string | null>(null);
  // The photo that was uploaded, and which square of it is the picture.
  const [photo, setPhoto] = useState<{ all: Photo; frame: Frame } | null>(null);
  const { rig, setRig, mark, undo, canUndo, restart } = useRigHistory(
    avatar?.rig ?? DEFAULT_RIG,
  );
  // The rig as it was before the user changed anything, to tell what they did.
  const [base, setBase] = useState(rig);
  const [played, setPlayed] = useState(rig);
  useEffect(() => {
    const rest = setTimeout(() => setPlayed(rig), REST);
    return () => clearTimeout(rest);
  }, [rig]);
  const [name, setName] = useState(avatar?.name ?? "");
  const [selected, setSelected] = useState<RigPart | null>(null);
  const [tool, setTool] = useState<RigTool>("shape");
  const [brush, setBrush] = useState(0.035);
  // Where the editor is zoomed in, or null for the whole picture.
  const [close, setClose] = useState<{
    x: number;
    y: number;
    zoom: number;
  } | null>(null);
  const [mood, setMood] = useState<AvatarMood>("idle");
  const [note, setNote] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const find = trpc.trustclaw.findAvatarFace.useMutation();
  const look = (image: string): Promise<FoundFace> =>
    find.mutateAsync({ image });
  const save = trpc.trustclaw.saveAvatar.useMutation({
    onSuccess: async ({ id }) => {
      await utils.trustclaw.getAvatars.invalidate();
      onSaved(id);
      onOpenChange(false);
    },
    onError: trpcToastOnError,
  });

  const src = avatar ? avatarSrc(avatar.id) : upload;
  const [picture, setPicture] = useState<Picture | null>(null);
  const [fitting, setFitting] = useState(false);
  const busy = find.isPending || fitting;
  const unsaved =
    !!upload || rig !== base || name.trim() !== (avatar?.name ?? "");
  const looked = useRef(false);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const stopped = () => closed.current;
  useEffect(() => {
    if (!src) return;
    let gone = false;
    void readPicture(src).then((read) => {
      if (!gone) setPicture(read);
    });
    return () => {
      gone = true;
    };
  }, [src]);
  const picked = selected && ovalOf(rig, selected);
  const zoom = close?.zoom ?? 1;
  const closeUp = (part: RigPart) => {
    const oval = ovalOf(rig, part);
    if (!oval) return null;
    const zoom = zoomFor(Math.max(oval.rx, oval.ry));
    // Where to zoom in on so that the part ends up in the middle, as far as
    // the picture still fills the frame.
    const origin = (centre: number) =>
      Math.min(1, Math.max(0, (centre * zoom - 0.5) / (zoom - 1)));
    return { x: origin(oval.cx), y: origin(oval.cy), zoom };
  };

  function change(next: AvatarRig) {
    mark();
    setRig(next);
    setNote(null);
  }

  function stepBack() {
    undo();
    setNote(null);
  }

  function select(part: RigPart | null) {
    setSelected(part);
    setClose((current) => current && part && closeUp(part));
  }

  function tap(x: number, y: number) {
    const part = partAt(rig, x, y);
    if (part && !samePart(part, selected)) select(part);
  }

  // Closing by accident would lose everything that was drawn.
  function keepOpen(event: Event) {
    if (!unsaved) return;
    event.preventDefault();
    setNote("Save your changes, or press Cancel to drop them.");
  }

  function keyDown(event: KeyboardEvent) {
    const typing =
      event.target instanceof HTMLInputElement && event.target.type !== "range";
    if (typing || event.shiftKey || event.key.toLowerCase() !== "z") return;
    if (!event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    if (!busy) stepBack();
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    let all: Photo;
    let image: string;
    try {
      all = await readPhoto(file);
      image = cutPhoto(all, middleFrame(all));
    } catch {
      setNote("That picture couldn't be read. Try a PNG, JPEG or WebP.");
      return;
    }
    setUpload(image);
    setPhoto({ all, frame: middleFrame(all) });
    setNote(null);
    setName(
      (current) => current || file.name.replace(/\.[^.]+$/, "").slice(0, 40),
    );
    setFitting(true);
    try {
      const face = await findFace(all, look);
      setUpload(face.image);
      setPhoto({ all, frame: face.frame });
      const read = face.found ? await readPicture(face.image) : null;
      setBase(face.rig);
      const ready = read
        ? (await fitAll(face.rig, read, stopped)).rig
        : face.rig;
      restart(ready);
      const looseHand = ready.sways.some((sway) => sway.hand && !sway.outline);
      setNote(
        face.found
          ? `Found the face. If a shape looks off, pick it and pull its edge into place.${looseHand ? " Brush over the hand so it waves cleanly." : ""}`
          : face.needsKey
            ? `${PLACE_HEAD} Add an AI key in Settings and I'll find faces for you.`
            : face.cantSee
              ? `This AI model can't look at pictures. ${PLACE_HEAD} Or pick another model in Settings.`
              : face.failed
                ? `The AI couldn't look just now. ${PLACE_HEAD}`
                : `I couldn't find the face. ${PLACE_HEAD}`,
      );
      if (!face.found) setSelected({ kind: "head" });
    } catch {
      setNote(`I couldn't look for the face. ${PLACE_HEAD}`);
      setSelected({ kind: "head" });
    } finally {
      setFitting(false);
    }
  }

  // Cuts the picture anew around the head, as the user has marked it, and
  // brings the rest of the face along.
  async function cropToHead() {
    if (!photo || busy) return;
    const { all, frame } = photo;
    const near = headFrame(all, frame, withoutStock(rig));
    const image = cutPhoto(all, near);
    setFitting(true);
    setNote(null);
    setClose(null);
    try {
      setUpload(image);
      setPhoto({ all, frame: near });
      const face = await find.mutateAsync({ image }).catch(() => null);
      const [mine, start] = face?.found
        ? [withoutStock(rig), withoutStock(base)]
        : [rig, base];
      const carry = (from: AvatarRig) =>
        reframe(followHead(from, start), frame, near);
      const next = face?.found
        ? mergeFound(carry(mine), face.rig, carry({ ...start, head: rig.head }))
        : carry(mine);
      const read = await readPicture(image);
      setBase(next);
      restart(read ? (await fitAll(next, read, stopped)).rig : next);
      setNote(
        face?.found
          ? "Found the face. If a shape looks off, pick it and pull its edge into place."
          : "Now pick any part that is off and pull it into place.",
      );
    } finally {
      setFitting(false);
    }
  }

  // An avatar from before shapes could follow their edges gets that the first
  // time it is opened.
  async function fitSaved() {
    if (!avatar || looked.current) return;
    if (avatar.rig.fitted || hasShapes(avatar.rig)) return;
    looked.current = true;
    const read = await readPicture(avatarSrc(avatar.id));
    if (!read) return;
    setFitting(true);
    const { rig: next, fitted } = await fitAll(avatar.rig, read, stopped);
    setFitting(false);
    if (fitted.length === 0) return;
    change(next);
    setBase(next);
    setNote(`${fittedNote(fitted.length)} Save to keep it.`);
  }

  // Looks for the face again and snaps every shape the user hasn't drawn
  // themselves to its edges. Without a model that can look, the shapes snap
  // from where they are.
  async function autoFit() {
    if (!src || !picture || busy) return;
    setFitting(true);
    setNote(null);
    try {
      const image = avatar ? await savedAvatarImage(avatar.id) : src;
      const face = await look(image).catch(() => null);
      const placed = face?.found ? mergeFound(rig, face.rig, base) : rig;
      const { rig: next, fitted } = await fitAll(placed, picture, stopped);
      if (placed !== rig || fitted.length > 0) change(next);
      setNote(
        fitted.length > 0
          ? fittedNote(fitted.length)
          : face?.found
            ? "Every shape is in place."
            : face?.needsKey
              ? "Nothing new to fit. Move each shape close to its spot first, or add an AI key in Settings and I'll find them for you."
              : face?.cantSee
                ? "This AI model can't look at pictures. Move each shape close to its spot first, or pick another model in Settings."
                : face && !face.failed
                  ? "Nothing new to fit. Move each shape close to its spot first, or brush over it with Select."
                  : "The AI couldn't look just now. Move each shape close to its spot, then try again.",
      );
    } catch {
      setNote("That didn't work. Try again in a moment.");
    } finally {
      setFitting(false);
    }
  }

  function fitSelected() {
    if (!selected || !picture) return;
    const next = fitPart(rig, selected, picture);
    if (next) change(next);
    setNote(
      next
        ? null
        : "No clear edge there. Brush over it with Select, or trace it.",
    );
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    void pick(event.dataTransfer.files[0]);
  }

  const progress = find.isPending ? "Finding the face…" : "Fitting the shapes…";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onKeyDown={keyDown}
        onEscapeKeyDown={keepOpen}
        onInteractOutside={keepOpen}
        className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl"
      >
        <DialogHeader>
          <DialogTitle>{avatar ? "Adjust avatar" : "New avatar"}</DialogTitle>
          <DialogDescription>
            {src
              ? "Pick a part, then pull its edge to exactly where you want it. Then save."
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
            <div className="space-y-3">
              <div className="bg-muted relative aspect-square w-full overflow-hidden rounded-xl">
                <div
                  className="absolute inset-0 transition-transform duration-200 motion-reduce:transition-none"
                  style={
                    close
                      ? {
                          transform: `scale(${zoom})`,
                          transformOrigin: `${close.x * 100}% ${close.y * 100}%`,
                        }
                      : undefined
                  }
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data URL or the user's own upload; nothing for the optimiser to do */}
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    onLoad={() => void fitSaved()}
                    className="size-full object-cover"
                  />
                  {!busy && (
                    <AvatarRigOverlay
                      rig={rig}
                      selected={selected}
                      zoom={zoom}
                      faint={tool !== "shape" && !!picked}
                      onSelect={setSelected}
                      onDragStart={() => {
                        mark();
                        setTool("shape");
                        setNote(null);
                      }}
                      onChange={setRig}
                    />
                  )}
                  {!busy && tool !== "shape" && selected && picked && (
                    <AvatarShapeBrush
                      rig={rig}
                      part={selected}
                      tool={tool}
                      brush={brush / zoom}
                      picture={picture}
                      onChange={change}
                      onTap={tap}
                    />
                  )}
                </div>
                {busy && (
                  <div className="bg-background/70 absolute inset-0 flex items-center justify-center gap-2 text-sm">
                    <Spinner /> {progress}
                  </div>
                )}
              </div>
              <p
                role="status"
                className={cn(
                  "text-muted-foreground text-sm",
                  (busy || !note) && "sr-only",
                )}
              >
                {busy ? progress : note}
              </p>
              {/* Kept on the page while it waits, so the keyboard doesn't lose its place. */}
              <div
                aria-busy={busy}
                onClickCapture={(event) => busy && event.stopPropagation()}
                className={cn("transition-opacity", busy && "opacity-50")}
              >
                <AvatarRigTools
                  rig={rig}
                  selected={selected}
                  tool={tool}
                  brush={brush}
                  canUndo={canUndo}
                  waiting={busy || !picture}
                  zoomed={!!close}
                  onZoom={() =>
                    setClose(close ? null : selected && closeUp(selected))
                  }
                  onFitAll={() => void autoFit()}
                  onFit={fitSelected}
                  onCrop={photo ? () => void cropToHead() : undefined}
                  onSelect={select}
                  onTool={setTool}
                  onBrush={setBrush}
                  onUndo={stepBack}
                  onChange={(next, typing) =>
                    typing ? setRig(next) : change(next)
                  }
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="space-y-2 text-center">
                <p className="text-muted-foreground text-sm">Live preview</p>
                <div className="flex items-end justify-center gap-4">
                  <LiveAvatar src={src} rig={played} size={128} mood={mood} />
                  <LiveAvatar src={src} rig={played} size={40} mood={mood} />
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

              <div className="space-y-1.5">
                <Label htmlFor="avatar-energy">Liveliness</Label>
                <input
                  id="avatar-energy"
                  type="range"
                  min={0.3}
                  max={1.8}
                  step={0.1}
                  disabled={busy}
                  value={rig.energy}
                  onChange={(event) =>
                    setRig({ ...rig, energy: Number(event.target.value) })
                  }
                  className="accent-primary w-full"
                />
              </div>

              <div className="space-y-1.5">
                <Label id="avatar-body">Body in the office</Label>
                <div
                  role="group"
                  aria-labelledby="avatar-body"
                  className="flex gap-1"
                >
                  {BODIES.map((item) => (
                    <Button
                      key={item.label}
                      type="button"
                      size="sm"
                      variant={rig.body === item.body ? "secondary" : "ghost"}
                      aria-pressed={rig.body === item.body}
                      disabled={busy}
                      onClick={() => setRig({ ...rig, body: item.body })}
                      className="flex-1 px-2"
                    >
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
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
            disabled={!src || !name.trim() || busy || save.isPending}
            onClick={() =>
              void save
                .mutateAsync({
                  id: avatar?.id,
                  name: name.trim(),
                  image: avatar ? undefined : (upload ?? undefined),
                  rig: { ...fitRig(rig), fitted: true },
                })
                .catch(() => undefined)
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
