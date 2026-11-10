export function UnsavedHint({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="text-muted-foreground text-xs" role="status">
      Unsaved changes
    </span>
  );
}
