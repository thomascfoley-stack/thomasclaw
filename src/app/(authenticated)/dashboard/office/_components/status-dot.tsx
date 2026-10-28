import { cn } from "~/lib/utils";
import { STATUS_LED, type BotStatus } from "./office-model";

export function StatusDot({
  status,
  className,
}: {
  status: BotStatus;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ background: STATUS_LED[status] }}
    />
  );
}
