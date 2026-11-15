// How to move through the 3D graph, shown until the user first does.
export function SpaceHint() {
  return (
    <p
      role="note"
      className="bg-background/70 text-muted-foreground pointer-events-none rounded-full px-3 py-1 text-center text-xs backdrop-blur"
    >
      <span className="hidden md:inline">
        Drag to orbit · Scroll to fly · Click an entity
      </span>
      <span className="md:hidden">
        Drag to orbit · Pinch to fly · Tap an entity
      </span>
    </p>
  );
}
