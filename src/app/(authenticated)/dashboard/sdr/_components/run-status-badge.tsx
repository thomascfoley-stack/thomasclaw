import { Badge } from "~/components/ui/badge";

// The status finalize wrote. "running" past its function's life is closed as
// failed by the backstop, so it never lingers.
export function RunStatusBadge({ status, mode }: { status: string; mode: string }) {
  const dry = mode === "dry_run" ? " (dry run)" : "";
  if (status === "succeeded") return <Badge variant="secondary">Succeeded{dry}</Badge>;
  if (status === "failed") return <Badge variant="destructive">Failed{dry}</Badge>;
  if (status === "blocked") return <Badge variant="outline" className="border-destructive text-destructive">Blocked{dry}</Badge>;
  return <Badge variant="outline">Running{dry}</Badge>;
}
