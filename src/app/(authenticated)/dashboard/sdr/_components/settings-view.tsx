import type { RouterOutputs } from "~/clients/trpc";
import { ConnectionsCard } from "./connections-card";
import { IdsFormCard } from "./ids-form-card";
import { KeysCard } from "./keys-card";
import { ReservedCompaniesCard } from "./reserved-companies-card";
import { SchedulesCard } from "./schedules-card";
import { TokenBudgetsCard } from "./token-budgets-card";

type Overview = RouterOutputs["sdr"]["getOverview"];

export function SettingsView({ overview }: { overview: Overview }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <KeysCard configured={overview.configured} />
        <ConnectionsCard />
        <SchedulesCard overview={overview} />
      </div>
      <div className="space-y-4">
        <IdsFormCard settings={overview.settings} />
        <ReservedCompaniesCard companies={overview.settings.reservedCompanies} />
        <TokenBudgetsCard lanes={overview.lanes} />
      </div>
    </div>
  );
}
