export function SceneHeader({ title, note }: { title: string; note: string }) {
  return (
    <div className="flex items-baseline justify-between px-3 py-2">
      <span
        className="text-[13px] font-semibold tracking-wide uppercase"
        style={{ color: "#f3ecdf" }}
      >
        {title}
      </span>
      <span className="text-xs" style={{ color: "#a89b8c" }}>
        {note}
      </span>
    </div>
  );
}
