// An invisible marker over a spot in a scene, so walkers know where to go.
export function SceneAnchor({
  x,
  y,
  gridWidth,
  gridHeight,
  spotRef,
}: {
  x: number;
  y: number;
  gridWidth: number;
  gridHeight: number;
  spotRef: (el: HTMLElement | null) => void;
}) {
  return (
    <span
      ref={spotRef}
      aria-hidden
      className="pointer-events-none absolute"
      style={{
        left: `${(x / gridWidth) * 100}%`,
        top: `${(y / gridHeight) * 100}%`,
        width: `${(16 / gridWidth) * 100}%`,
        height: `${(20 / gridHeight) * 100}%`,
      }}
    />
  );
}
