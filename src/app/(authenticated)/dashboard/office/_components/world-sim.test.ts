import { describe, expect, it } from "vitest";
import type { OfficeBot } from "./office-model";
import {
  buildWorld,
  findPath,
  layoutKeyOf,
  groupsOfKey,
  type TeamGroup,
} from "./world-layout";
import { WorldSim } from "./world-sim";

const now = Date.UTC(2026, 9, 27, 20, 0);
const minutesAgo = (m: number) => new Date(now - m * 60_000).toISOString();

function bot(
  id: string,
  team: string,
  status: OfficeBot["status"],
  idleMinutes = 0,
  kind: OfficeBot["kind"] = "agent",
): OfficeBot {
  return {
    id,
    source: "feed",
    kind,
    name: id,
    team,
    role: null,
    status,
    currentTask: null,
    lastActiveAt: minutesAgo(idleMinutes),
    waitingOn: [],
    recentActivity: [],
    action: null,
  };
}

function groupsOf(bots: OfficeBot[]): TeamGroup[] {
  const map = new Map<string, TeamGroup>();
  for (const b of bots) {
    const g = map.get(b.team) ?? {
      team: b.team,
      source: b.source,
      members: [],
    };
    g.members.push({
      id: b.id,
      kind:
        b.kind === "schedule"
          ? "cabinet"
          : b.kind === "source"
            ? "rack"
            : "desk",
    });
    map.set(b.team, g);
  }
  return [...map.values()];
}

describe("buildWorld", () => {
  const kinds: OfficeBot["kind"][] = ["agent", "schedule", "source"];
  const teams = Array.from({ length: 9 }, (_, t) =>
    Array.from({ length: (t % 7) + 1 }, (_, i) =>
      bot(
        `t${t}-b${i}`,
        `Team ${t}`,
        "working",
        0,
        kinds[(t + i) % kinds.length],
      ),
    ),
  ).flat();
  const world = buildWorld(groupsOf(teams));

  it("gives every bot a station of its kind", () => {
    expect(world.stations.size).toBe(teams.length);
    expect(world.stations.get("t1-b1")?.kind).toBe("rack");
    expect(world.stations.get("t1-b0")?.kind).toBe("cabinet");
    expect(world.stations.get("t0-b0")?.kind).toBe("desk");
  });

  it("can walk from the lobby to every desk and every break spot", () => {
    const targets = [
      ...[...world.stations.values()].flatMap((st) =>
        st.seat ? [st.seat] : [],
      ),
      ...[...world.stations.values()].map((st) => ({
        key: `stand:${st.botId}`,
        tile: st.stand,
      })),
      ...Object.values(world.spots).flat(),
    ];
    for (const spot of targets) {
      expect(
        findPath(world, world.spawn.tile, spot.tile),
        spot.key,
      ).not.toBeNull();
    }
  });

  it("round-trips the layout key", () => {
    const groups = groupsOf(teams);
    expect(groupsOfKey(layoutKeyOf(groups))).toEqual(groups);
  });
});

describe("WorldSim", () => {
  const bots = [
    bot("busy", "GTM", "working"),
    bot("asking", "GTM", "waiting"),
    bot("gone", "GTM", "offline"),
    bot("sleepy", "Ops", "idle", 200),
    bot("player-a", "Ops", "idle", 50),
    bot("player-b", "Ops", "idle", 40),
    bot("fresh", "Ops", "idle", 5),
  ];
  const world = buildWorld(groupsOf(bots));
  const sim = new WorldSim(world);
  sim.motion = false;
  sim.sync(bots, now);
  const places = sim.places();

  it("seats working and waiting bots at their desks", () => {
    expect(places.get("busy")).toBe("desk");
    expect(places.get("asking")).toBe("desk");
  });

  it("takes offline bots out of the office", () => {
    expect(places.get("gone")).toBe("away");
  });

  it("puts bots idle 70 minutes or more to bed", () => {
    expect(places.get("sleepy")).toBe("nap");
  });

  it("sends the two longest-idle awake bots to the tennis court", () => {
    expect(places.get("player-a")).toBe("court");
    expect(places.get("player-b")).toBe("court");
  });

  it("lets the other idle bots take a break somewhere", () => {
    expect([
      "desk",
      "kitchen",
      "lounge",
      "bath",
      "bench",
      "stroll",
      "smoke",
    ]).toContain(places.get("fresh"));
  });

  it("finds the bot under a click", () => {
    const busy = sim.actors.get("busy")!;
    expect(sim.hitTest(busy.x, busy.y - 8)).toBe("busy");
  });
});

describe("free time", () => {
  it("sends everyone who is in the office out to the dumpster", () => {
    const bots = [
      bot("busy", "GTM", "working"),
      bot("asking", "GTM", "waiting"),
      bot("gone", "GTM", "offline"),
      bot("sleepy", "Ops", "idle", 200),
    ];
    const world = buildWorld(groupsOf(bots));
    const sim = new WorldSim(world);
    sim.motion = false;
    sim.freeTime = true;
    sim.sync(bots, now);
    const places = sim.places();
    expect(places.get("busy")).toBe("smoke");
    expect(places.get("asking")).toBe("smoke");
    expect(places.get("sleepy")).toBe("smoke");
    expect(places.get("gone")).toBe("away");
  });
});
