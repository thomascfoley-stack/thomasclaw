import { ShieldAlert } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";

export function RadarLockedNotice() {
  return (
    <div className="mx-auto w-full max-w-6xl p-4 md:p-6">
      <EmptyState
        icon={ShieldAlert}
        title="Radar is locked"
        description="Radar needs the HydraDB sign-in lock. An admin must set AUTH_DOMAIN_LOCK=true (runbook step 4)."
      />
    </div>
  );
}
