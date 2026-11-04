import type { RouterOutputs } from "~/clients/trpc";
import { CompanyListsCard } from "./company-lists-card";
import { ConnectionsCard } from "./connections-card";
import { EmailRampCard } from "./email-ramp-card";
import { IdsFormCard } from "./ids-form-card";
import { KeysCard } from "./keys-card";
import { SchedulesCard } from "./schedules-card";

type Overview = RouterOutputs["sdr"]["getOverview"];

// Global settings. Per-lane knobs (schedule, caps, titles, budgets) live on
// each lane card's Settings sheet; campaigns on the Campaigns tab.
export function SettingsView({ overview }: { overview: Overview }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <KeysCard configured={overview.configured} />
        <ConnectionsCard />
        <EmailRampCard
          ramp={overview.settings.emailRamp}
          isDefault={overview.settings.emailRampIsDefault}
          ptDate={overview.ptDate}
          max={overview.limits.perDayMax}
        />
      </div>
      <div className="space-y-4">
        <IdsFormCard settings={overview.settings} />
        <CompanyListsCard
          reserved={overview.settings.reservedCompanies}
          competitors={overview.settings.competitorCompanies}
        />
        <SchedulesCard overview={overview} />
      </div>
    </div>
  );
}
