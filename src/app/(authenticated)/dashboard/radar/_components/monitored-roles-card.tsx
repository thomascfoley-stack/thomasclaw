"use client";

import { trpc } from "~/clients/trpc";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Checkbox } from "~/components/ui/checkbox";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { TRACKED_ROLE_LABELS } from "~/server/radar/config";
import { TRACKED_ROLES, type TrackedRole } from "~/server/radar/types";

export function MonitoredRolesCard({
  monitoredRoles,
}: {
  monitoredRoles: TrackedRole[];
}) {
  const utils = trpc.useUtils();
  const updateSettings = trpc.radar.updateSettings.useMutation({
    onMutate: async ({ monitoredRoles: next }) => {
      if (!next) return;
      await utils.radar.getSettings.cancel();
      utils.radar.getSettings.setData(undefined, (prev) =>
        prev
          ? { ...prev, settings: { ...prev.settings, monitoredRoles: next } }
          : prev,
      );
    },
    onSettled: () => {
      void utils.radar.getSettings.invalidate();
      void utils.radar.getReps.invalidate();
    },
  });

  const toggle = async (role: TrackedRole, checked: boolean) => {
    const next = checked
      ? TRACKED_ROLES.filter((r) => r === role || monitoredRoles.includes(r))
      : monitoredRoles.filter((r) => r !== role);
    if (next.length === 0) return;
    try {
      await updateSettings.mutateAsync({ monitoredRoles: next });
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          Monitored roles
          {updateSettings.isPending && <Spinner size="sm" />}
        </CardTitle>
        <CardDescription>
          Unchecked roles stay in the roster but are not scanned. Pinned reps
          are always scanned.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {TRACKED_ROLES.map((role) => {
            const checked = monitoredRoles.includes(role);
            const isLast = checked && monitoredRoles.length === 1;
            const id = `radar-role-${role}`;
            return (
              <li key={role} className="flex items-center gap-2">
                <Checkbox
                  id={id}
                  checked={checked}
                  disabled={isLast}
                  onCheckedChange={(v) => void toggle(role, v === true)}
                />
                <Label htmlFor={id} className="text-sm font-normal">
                  {TRACKED_ROLE_LABELS[role]}
                </Label>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
