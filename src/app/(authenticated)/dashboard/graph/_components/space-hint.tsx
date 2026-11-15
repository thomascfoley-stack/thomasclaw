// How to move through the 3D graph, shown until the user first does.
export function SpaceHint() {
  return (
    <p
      role="note"
      className="border-border bg-popover text-muted-foreground pointer-events-none max-w-sm rounded-lg border px-2.5 py-1.5 text-center text-xs shadow-sm"
    >
      <span className="hidden md:inline">
        Drag to orbit, right-drag to look around, scroll or W A S D to fly,
        click an entity to go to it.
      </span>
      <span className="md:hidden">
        Drag to orbit, pinch to fly, tap an entity to go to it.
      </span>
    </p>
  );
}
