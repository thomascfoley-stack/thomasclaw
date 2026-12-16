"use client";

import { Building2, User, Users, Zap } from "lucide-react";
import { trpc } from "~/clients/trpc";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { useHydraOn } from "../../_components/use-hydra-on";
import {
  graphScopeParam,
  MY_SCOPE,
  parseGraphScope,
  ULTRA_SCOPE,
  type GraphScope,
} from "./graph-scope";

// Whose graph the explorer shows: the user's own, the company's (employees),
// what their Ultra Agent runs found, or a shared space they are in. Without a
// site-wide HydraDB shared spaces have no graph, and Ultra Agent needs a key of
// one's own; nothing is shown when that leaves no choice. Listing the spaces is
// also what puts an employee in the company brain on a first visit.
export function GraphScopePicker({
  scope,
  onChange,
}: {
  scope: GraphScope;
  onChange: (scope: GraphScope) => void;
}) {
  const hydraOn = useHydraOn();
  const { data: hydraKey } = trpc.trustclaw.getHydraKeyStatus.useQuery(
    undefined,
    { staleTime: 5 * 60_000 },
  );
  const {
    data: allSpaces,
    error,
    refetch,
  } = trpc.office.spaces.list.useQuery(undefined, {
    staleTime: 30_000,
  });
  const spaces = hydraOn ? allSpaces : [];
  const ultra =
    hydraOn || scope.kind === "ultra" || (hydraKey?.hasKey ?? false);
  const value = graphScopeParam(scope);
  const listed =
    scope.kind !== "space" ||
    (spaces ?? []).some((s) => s.id === scope.spaceId);

  if (!hydraOn && !ultra && scope.kind === "me") return null;

  return (
    <Select
      value={value}
      onValueChange={(v) => onChange(parseGraphScope(v))}
      onOpenChange={(open) => {
        if (open && error) void refetch();
      }}
    >
      <SelectTrigger
        aria-label="Graph scope"
        className="max-w-[11rem] min-w-0 data-[size=default]:h-11 sm:max-w-[14rem] sm:data-[size=default]:h-8"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value={MY_SCOPE}>
          <User />
          My graph
        </SelectItem>
        {(spaces ?? [])
          .filter((s) => s.company)
          .map((s) => (
            <SelectItem
              key={s.id}
              value={graphScopeParam({ kind: "space", spaceId: s.id })}
            >
              <Building2 />
              Company graph
            </SelectItem>
          ))}
        {ultra && (
          <SelectItem value={ULTRA_SCOPE}>
            <Zap />
            Ultra Agent
          </SelectItem>
        )}
        {(spaces ?? [])
          .filter((s) => !s.company)
          .map((s) => (
            <SelectItem
              key={s.id}
              value={graphScopeParam({ kind: "space", spaceId: s.id })}
            >
              <Users />
              <span className="truncate">{s.name}</span>
            </SelectItem>
          ))}
        {!listed && (
          <SelectItem value={value} disabled>
            <Users />
            {spaces === undefined && !error ? "Loading…" : "Shared space"}
          </SelectItem>
        )}
        {error && (
          <p className="text-muted-foreground px-2 py-1.5 text-xs">
            Couldn&apos;t load shared spaces. Reopen to try again.
          </p>
        )}
      </SelectContent>
    </Select>
  );
}
