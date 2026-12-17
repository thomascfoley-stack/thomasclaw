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
import { faceNote, NOT_FOUND, shownTo } from "./avatar-face-note";
import { findFace, loadFinders, type MarkedFace } from "./avatar-find-face";
import {
  fitAll,
  fitPart,
  isTouched,
  mergeFound,
  nextBase,
  ownParts,
  partAfter,
  savedBase,
  withoutStock,
} from "./avatar-fit";
import {
  followHead,
  headFrame,
  middleFrame,
  reframe,
  wholeFrame,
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
  avatarSrc,
  cutPhoto,
  loadPicture,
  readPhoto,
  savedAvatarPhoto,
  type Photo,
} from "./avatar-upload";
import { LiveAvatar } from "./live-avatar";
import { useCloserLook } from "./use-closer-look";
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
  const history = useRigHistory(
    avatar?.rig ?? DEFAULT_RIG,
    avatar && savedBase(avatar.rig),
  );
  const { rig, base, setRig, mark, canUndo } = history;
  // The rig that is there without the user having changed anything.
  const [given, setGiven] = useState(rig);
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
  const [work, setWork] = useState<"finding" | "fitting" | null>(null);
  const busy = work !== null;
  const unsaved =
    !!upload || rig !== given || name.trim() !== (avatar?.name ?? "");
  // Whether something saw the face for sure, so a guess can't replace it.
  const seen = useRef(!!avatar);
  useEffect(() => {
    if (!seen.current) void loadFinders();
  }, []);
  const fittedOnce = useRef(false);
  // How often better marks have come.
  const [improved, setImproved] = useState(0);
  const { looking, begin, hold, look } = useCloserLook({
    isUntouched: () => !isTouched(history.now().rig, history.now().base),
    onBetter: (marks) => {
      const { rig: before } = history.now();
      history.improve(marks);
      const { rig: after } = history.now();
      setSelected((part) => part && partAfter(part, before, after));
      setImproved((times) => times + 1);
    },
    onMove: (all, marks) => {
      show(all, marks.frame);
      const { energy, body } = history.now().rig;
      history.restart({ ...marks.rig, energy, body });
      setSelected(null);
      setClose(null);
    },
  });
  // What the AI model makes of a face. It isn't asked about one the browser is
  // sure of.
  async function lookCloser(
    all: Photo,
    face: MarkedFace,
    signal: AbortSignal,
    kept?: Frame,
  ) {
    const sure = face.state === "sure";
    const looked = sure ? null : await look(all, face, signal, kept);
    if (sure || looked?.state === "found") seen.current = true;
    return looked;
  }
  useEffect(() => {
    if (!src) return;
    let gone = false;
    void loadPicture(src).then((read) => {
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
    if (history.undoesLook) begin();
    history.undo();
    setNote(null);
  }

  function show(all: Photo, frame: Frame) {
    const image = cutPhoto(all, frame);
    setUpload(image);
    setPhoto({ all, frame });
    return image;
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

  // Whether the browser's marks go into the rig.
  const canUse = ({ state }: MarkedFace) =>
    state === "sure" || (state === "unsure" && !seen.current);

  async function pick(file: File | undefined) {
    if (!file) return;
    const signal = begin();
    let all: Photo;
    try {
      all = await readPhoto(file);
      if (signal.aborted) return;
      show(all, middleFrame(all));
    } catch {
      if (signal.aborted) return;
      setNote("That picture couldn't be read. Try a PNG, JPEG or WebP.");
      return;
    }
    setNote(null);
    setName(
      (current) => current || file.name.replace(/\.[^.]+$/, "").slice(0, 40),
    );
    setWork("finding");
    try {
      const face = await findFace(all);
      if (signal.aborted) return;
      show(all, face.frame);
      history.restart(face.rig);
      setWork(null);

      const looked = await lookCloser(all, face, signal);
      if (signal.aborted) return;
      const { rig: now, base } = history.now();
      const note = faceNote(face.state, looked, now);
      if (seen.current || face.state === "unsure") {
        const loose = now.sways.some((sway) => sway.hand && !sway.outline);
        setNote(
          loose ? `${note} Brush over the hand so it waves cleanly.` : note,
        );
      } else if (!isTouched(now, base)) {
        setNote(note);
        setSelected({ kind: "head" });
      } else if (looked?.otherModel) {
        setNote(shownTo(looked.otherModel));
      }
    } catch {
      if (signal.aborted) return;
      setNote(NOT_FOUND);
      setSelected({ kind: "head" });
    } finally {
      if (!signal.aborted) setWork(null);
    }
  }

  // Cuts the picture anew around the head, as the user has marked it, and
  // brings the rest of the face along.
  async function cropToHead() {
    if (!photo || busy) return;
    const { all, frame } = photo;
    const near = headFrame(all, frame, withoutStock(rig));
    const signal = begin();
    setWork("finding");
    setNote(null);
    setClose(null);
    try {
      const image = show(all, near);
      const face = await findFace(all, near);
      if (signal.aborted) return;
      const found = canUse(face);
      // A face that was seen and is still where it was needn't be looked for.
      const settled = seen.current && !ownParts(rig, base).head;
      const [mine, start] = found
        ? [withoutStock(rig), withoutStock(base)]
        : [rig, base];
      const carry = (from: AvatarRig) =>
        reframe(followHead(from, start), frame, near);
      const [now, was] = [carry(mine), carry({ ...start, head: rig.head })];
      const next = found ? mergeFound(now, face.rig, was) : now;
      setWork("fitting");
      const read = await loadPicture(image);
      const ready = read
        ? (await fitAll(next, read, () => signal.aborted, face.rig)).rig
        : next;
      if (signal.aborted) return;
      history.restart(ready, nextBase(ready, now, was));
      setWork(null);

      const looked = settled ? null : await lookCloser(all, face, signal, near);
      if (signal.aborted) return;
      setNote(
        faceNote(
          found ? face.state : "none",
          looked,
          history.now().rig,
          "Now pick any part that is off and pull it into place.",
        ),
      );
    } catch {
      if (signal.aborted) return;
      // The marks are still those of the square from before.
      setUpload(upload);
      setPhoto(photo);
      setNote("That didn't work. Try again in a moment.");
    } finally {
      if (!signal.aborted) setWork(null);
    }
  }

  // An avatar from before shapes could follow their edges gets that the first
  // time it is opened.
  async function fitSaved() {
    if (!avatar || fittedOnce.current) return;
    if (avatar.rig.fitted || hasShapes(avatar.rig)) return;
    fittedOnce.current = true;
    const signal = begin();
    const read = await loadPicture(avatarSrc(avatar.id));
    if (!read || signal.aborted) return;
    setWork("fitting");
    const { rig: next, fitted } = await fitAll(
      avatar.rig,
      read,
      () => signal.aborted,
    );
    if (signal.aborted) return;
    setWork(null);
    if (fitted.length === 0) return;
    change(next);
    setGiven(next);
    setNote(`${fittedNote(fitted.length)} Save to keep it.`);
  }

  // Looks for the face again and snaps every shape the user hasn't drawn
  // themselves to its edges. When nobody can find it, the shapes snap from
  // where they are.
  async function autoFit() {
    if (!picture || busy) return;
    const signal = begin();
    setWork("finding");
    setNote(null);
    try {
      const all = photo?.all ?? (avatar && (await savedAvatarPhoto(avatar.id)));
      if (!all || signal.aborted) return;
      const kept = photo?.frame ?? wholeFrame(all);
      const face = await findFace(all, kept);
      if (signal.aborted) return;
      const found = canUse(face);
      const placed = found ? mergeFound(rig, face.rig, base) : rig;
      setWork("fitting");
      const { rig: next, fitted } = await fitAll(
        placed,
        picture,
        () => signal.aborted,
        face.rig,
      );
      if (signal.aborted) return;
      const changed = found || fitted.length > 0;
      if (changed) change(next);
      history.settle(nextBase(next, rig, base), changed);
      setWork(null);

      const looked = await lookCloser(all, face, signal, kept);
      if (signal.aborted) return;
      setNote(
        faceNote(
          found ? face.state : "none",
          looked,
          history.now().rig,
          fitted.length > 0
            ? fittedNote(fitted.length)
            : "Nothing new to fit. Move each shape close to its spot first, or brush over it with Select.",
        ),
      );
    } catch {
      if (!signal.aborted) setNote("That didn't work. Try again in a moment.");
    } finally {
      if (!signal.aborted) setWork(null);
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

  const progress =
    work === "finding" ? "Finding the face…" : "Fitting the shapes…";
  const line =
    note ?? (looking ? "Looking closer with your AI model…" : undefined);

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
              <div
                onPointerDownCapture={hold}
                className="bg-muted relative aspect-square w-full overflow-hidden rounded-xl"
              >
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
                      improved={improved}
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
                  (busy || !line) && "sr-only",
                )}
              >
                {busy ? progress : line}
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
            onClick={() => {
              // What is saved is what is there now.
              begin();
              void save
                .mutateAsync({
                  id: avatar?.id,
                  name: name.trim(),
                  image: avatar ? undefined : (upload ?? undefined),
                  rig: { ...fitRig(rig), fitted: true },
                })
                .catch(() => undefined);
            }}
          >
            {save.isPending && <Spinner />}
            Save avatar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
