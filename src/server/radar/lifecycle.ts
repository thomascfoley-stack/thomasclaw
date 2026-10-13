import "server-only";

import { classifyTrackedRole, isCeoTitle } from "./roles";
import type { RepEventType, RepStatus, TrackedRole } from "./types";

// Pure rep lifecycle decisions (docs/competitor-radar.md section 3.12).
// roster.ts and rep-actions.ts apply the returned updates with conditional
// updateMany calls and write the planned events as RadarRepEvent rows.

export type RepSnapshot = {
  id: string;
  competitorId: string;
  status: RepStatus;
  role: TrackedRole | null;
  isCeo: boolean;
  pinned: boolean;
  title: string | null;
};

// competitorId/companyName are optional extensions of the doc contract: they
// let a departed rep who reappears at ANOTHER competitor move there.
export type RepObservation = {
  title: string | null;
  role: TrackedRole | null;
  isCeo: boolean;
  competitorId?: string;
  companyName?: string | null;
};

export type PlannedRepEvent = {
  type: RepEventType;
  fromValue: string | null;
  toValue: string | null;
  // The competitor the event is about, when it is not the rep's competitor
  // before the update (a move: departed under the old, joined under the new).
  competitorId?: string;
};

export type RepDecision = {
  update: {
    status?: RepStatus;
    role?: TrackedRole | null;
    isCeo?: boolean;
    title?: string | null;
    departedAt?: Date | null;
    departedToCompany?: string | null;
    pinned?: boolean;
    competitorId?: string;
  };
  events: PlannedRepEvent[];
};

// RadarRepEvent values for ceo_changed.
export const CEO_EVENT_VALUES = { ceo: "ceo", notCeo: "not_ceo" } as const;

export function ceoChangedEvent(from: boolean, to: boolean): PlannedRepEvent {
  return {
    type: "ceo_changed",
    fromValue: from ? CEO_EVENT_VALUES.ceo : CEO_EVENT_VALUES.notCeo,
    toValue: to ? CEO_EVENT_VALUES.ceo : CEO_EVENT_VALUES.notCeo,
  };
}

// Role + CEO flag for a title, as stored on RadarRep.
export function observeTitle(title: string | null): RepObservation {
  return {
    title,
    role: classifyTrackedRole(title),
    isCeo: isCeoTitle(title),
  };
}

// Only active reps are scanned, and only when pinned or their role is
// switched on in RadarSettings.monitoredRoles. Switching a role off never
// changes a rep's status: the rep simply stops being scanned.
export function isRepMonitored(
  rep: { status: string; pinned: boolean; role: string | null },
  monitoredRoles: readonly TrackedRole[],
): boolean {
  if (rep.status !== "active") return false;
  if (rep.pinned) return true;
  return rep.role !== null && monitoredRoles.some((r) => r === rep.role);
}

function refreshEvents(
  existing: RepSnapshot,
  observed: RepObservation,
): PlannedRepEvent[] {
  const events: PlannedRepEvent[] = [];
  if (existing.role !== observed.role) {
    events.push({
      type: "role_changed",
      fromValue: existing.role,
      toValue: observed.role,
    });
  }
  if (existing.isCeo !== observed.isCeo) {
    events.push(ceoChangedEvent(existing.isCeo, observed.isCeo));
  }
  return events;
}

// Section 3.12 table. null = skip (an unknown person with an untracked title).
export function decideRosterObservation(
  existing: RepSnapshot | null,
  observed: RepObservation,
): RepDecision | null {
  if (!existing) {
    if (!observed.role) return null;
    return {
      update: {
        status: "active",
        role: observed.role,
        isCeo: observed.isCeo,
        title: observed.title,
        ...(observed.competitorId
          ? { competitorId: observed.competitorId }
          : {}),
      },
      events: [{ type: "joined", fromValue: null, toValue: observed.role }],
    };
  }

  // Removed by the owner: refresh the title only, never reactivate.
  if (existing.status === "excluded") {
    return { update: { title: observed.title }, events: [] };
  }

  const movedCompetitor =
    observed.competitorId !== undefined &&
    observed.competitorId !== existing.competitorId;

  if (existing.status === "departed" || existing.status === "out_of_scope") {
    if (!observed.role)
      return { update: { title: observed.title }, events: [] };
    return {
      update: {
        status: "active",
        role: observed.role,
        isCeo: observed.isCeo,
        title: observed.title,
        departedAt: null,
        departedToCompany: null,
        ...(movedCompetitor ? { competitorId: observed.competitorId } : {}),
      },
      events: [
        {
          type: "joined",
          fromValue: existing.status,
          toValue: observed.role,
          ...(movedCompetitor && observed.competitorId
            ? { competitorId: observed.competitorId }
            : {}),
        },
      ],
    };
  }

  // existing.status === "active"
  if (movedCompetitor && observed.role) {
    // Left one competitor for another between two roster refreshes.
    return {
      update: {
        role: observed.role,
        isCeo: observed.isCeo,
        title: observed.title,
        competitorId: observed.competitorId,
      },
      events: [
        {
          type: "departed",
          fromValue: existing.status,
          toValue: observed.companyName ?? null,
          competitorId: existing.competitorId,
        },
        {
          type: "joined",
          fromValue: "departed",
          toValue: observed.role,
          ...(observed.competitorId
            ? { competitorId: observed.competitorId }
            : {}),
        },
      ],
    };
  }
  if (movedCompetitor) {
    // Seen at another competitor with an untracked title: they left ours.
    // The caller stamps departedAt (this function has no clock).
    return {
      update: {
        status: "departed",
        title: observed.title,
        isCeo: observed.isCeo,
        departedToCompany: observed.companyName ?? null,
      },
      events: [
        {
          type: "departed",
          fromValue: existing.status,
          toValue: observed.companyName ?? null,
        },
      ],
    };
  }

  if (observed.role) {
    return {
      update: {
        role: observed.role,
        isCeo: observed.isCeo,
        title: observed.title,
      },
      events: refreshEvents(existing, observed),
    };
  }

  if (existing.pinned) {
    // Pinned reps are never auto-removed except "departed".
    return {
      update: { role: null, isCeo: observed.isCeo, title: observed.title },
      events: refreshEvents(existing, observed),
    };
  }

  const events: PlannedRepEvent[] = [
    { type: "out_of_scope", fromValue: existing.role, toValue: observed.title },
  ];
  if (existing.isCeo !== observed.isCeo) {
    events.push(ceoChangedEvent(existing.isCeo, observed.isCeo));
  }
  return {
    update: {
      status: "out_of_scope",
      isCeo: observed.isCeo,
      title: observed.title,
    },
    events,
  };
}

// Profile re-check of an active rep missing from this week's roster.
// profile null = the scraper did not return the rep (no evidence: stays).
export function decideRecheckOutcome(
  rep: RepSnapshot,
  profile: {
    atCompetitor: boolean;
    title: string | null;
    currentCompanyName: string | null;
  } | null,
  now: Date,
): RepDecision & { missed: boolean } {
  if (rep.status !== "active") {
    return { update: {}, events: [], missed: false };
  }
  if (!profile) return { update: {}, events: [], missed: true };

  if (!profile.atCompetitor) {
    return {
      update: {
        status: "departed",
        departedAt: now,
        departedToCompany: profile.currentCompanyName,
      },
      events: [
        {
          type: "departed",
          fromValue: rep.status,
          toValue: profile.currentCompanyName,
        },
      ],
      missed: false,
    };
  }

  const observed = observeTitle(profile.title);
  if (observed.role || rep.pinned) {
    return {
      update: {
        role: observed.role,
        isCeo: observed.isCeo,
        title: observed.title,
      },
      events: refreshEvents(rep, observed),
      missed: false,
    };
  }

  const events: PlannedRepEvent[] = [
    { type: "out_of_scope", fromValue: rep.role, toValue: observed.title },
  ];
  if (rep.isCeo !== observed.isCeo) {
    events.push(ceoChangedEvent(rep.isCeo, observed.isCeo));
  }
  return {
    update: {
      status: "out_of_scope",
      isCeo: observed.isCeo,
      title: observed.title,
    },
    events,
    missed: false,
  };
}
