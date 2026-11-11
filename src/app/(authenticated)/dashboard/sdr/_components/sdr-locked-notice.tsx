import { ShieldAlert } from "lucide-react";
import { EmptyState } from "~/components/core/empty-state";

export function SdrLockedNotice() {
  return (
    <div className="mx-auto w-full max-w-6xl p-4 md:p-6">
      <EmptyState
        icon={ShieldAlert}
        title="The SDR is locked"
        description="The SDR needs the HydraDB sign-in lock. Set AUTH_DOMAIN_LOCK=true in production."
      />
    </div>
  );
}
