import { describe, expect, it } from "vitest";
import { groupBots } from "./group-bots";
import { clickHint, freshWaitingIds, type OfficeBot } from "./office-model";
import {
  buildWorld,
  findPath,
  walkableAt,
  layoutKeyOf,
  groupsOfKey,
  type TeamGroup,
} from "./world-layout";
import { EFFECT_MS, transitionEffect, WorldSim } from "./world-sim";
import {
  canvasDpr,
  MAX_CANVAS_PIXELS,
  pinchZoom,
  REPLAY_STEP_MS,
  replayProgress,
  wheelZoom,
} from "./world-view";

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

  it("keeps everything reachable in every frame shape, decor included", () => {
    for (const aspect of [1.25, 1.7, 2.3]) {
      const shaped = buildWorld(groupsOf(teams), aspect);
      expect(shaped.stations.size).toBe(teams.length);
      const targets = [
        ...[...shaped.stations.values()].map((st) => st.stand),
        ...Object.values(shaped.spots)
          .flat()
          .map((spot) => spot.tile),
      ];
      for (const tile of targets) {
        expect(
          findPath(shaped, shaped.spawn.tile, tile),
          `${aspect}: ${tile.x},${tile.y}`,
        ).not.toBeNull();
      }
    }
  });

  it("sets the building in grounds nobody can walk on", () => {
    const { building, cols, rows } = world;
    expect(building.x).toBeGreaterThan(0);
    expect(building.y).toBeGreaterThan(0);
    for (let x = 0; x < cols; x++) {
      expect(walkableAt(world, x, 0)).toBe(false);
      expect(walkableAt(world, x, rows - 1)).toBe(false);
    }
    for (const f of world.furniture) {
      if (!f.solid) continue;
      for (let y = f.y; y < f.y + f.h; y++) {
        for (let x = f.x; x < f.x + f.w; x++) {
          expect(walkableAt(world, x, y), `${f.kind} at ${x},${y}`).toBe(false);
        }
      }
    }
  });
});

describe("an agent's own tasks", () => {
  const agents = ["lena", "jim", "ana", "raj", "kim", "olu"];
  const members: TeamGroup["members"] = [
    ...agents.map((id) => ({ id, kind: "desk" as const })),
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `lena-task-${i}`,
      kind: "cabinet" as const,
      owner: "lena",
    })),
    { id: "jim-task", kind: "cabinet", owner: "jim" },
    { id: "olu-task", kind: "cabinet", owner: "olu" },
    { id: "orphan", kind: "cabinet", owner: "someone-who-left" },
    { id: "shared", kind: "cabinet" },
  ];
  const groups: TeamGroup[] = [
    { team: "Agents", source: "app", members },
    {
      team: "Scheduled tasks",
      source: "app",
      members: [{ id: "loose", kind: "cabinet" }],
    },
  ];
  const world = buildWorld(groups);
  const at = (id: string) => world.stations.get(id)!;

  it("stand right beside their agent's desk, in the same room", () => {
    const desk = at("lena");
    for (let i = 0; i < 4; i++) {
      const cabinet = at(`lena-task-${i}`);
      expect(cabinet.kind).toBe("cabinet");
      expect(cabinet.y).toBe(desk.y);
      expect(cabinet.x).toBe(desk.x + 2 + i * 2);
    }
    expect(at("jim-task").y).toBe(at("jim").y);
    expect(at("jim-task").x).toBe(at("jim").x + 2);
    expect(at("olu-task").x).toBe(at("olu").x + 2);
    const room = (id: string) =>
      world.roomOf[at(id).stand.y * world.cols + at(id).stand.x];
    expect(room("lena-task-0")).toBe(room("lena"));
    expect(room("jim-task")).toBe(room("lena"));
  });

  it("go to the wall past four, or when the owner has no desk here", () => {
    const desk = at("lena");
    for (const id of ["lena-task-4", "lena-task-5", "orphan", "shared"]) {
      expect(at(id).y, id).toBeLessThan(desk.y);
    }
    expect(world.stations.size).toBe(members.length + 1);
  });

  it("leave every desk, cabinet and break spot reachable, with nothing overlapping", () => {
    const taken = new Set<string>();
    for (const st of world.stations.values()) {
      for (let i = 0; i < st.w; i++) {
        const key = `${st.x + i},${st.y}`;
        expect(taken.has(key), `${st.botId} overlaps at ${key}`).toBe(false);
        taken.add(key);
      }
    }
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

  it("round-trip the layout key with their owner", () => {
    expect(groupsOfKey(layoutKeyOf(groups))).toEqual(groups);
  });

  it("keep the plain desk grid in a room where nobody owns anything", () => {
    const plain: TeamGroup[] = [
      {
        team: "Agents",
        source: "app",
        members: members.map(({ id, kind }) => ({ id, kind })),
      },
    ];
    const grid = buildWorld(plain);
    const lena = grid.stations.get("lena")!;
    expect(grid.stations.get("lena-task-0")!.y).toBeLessThan(lena.y);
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
  it("sends idle bots to the dumpster and leaves busy ones at their desks", () => {
    const bots = [
      bot("busy", "GTM", "working"),
      bot("asking", "GTM", "waiting"),
      bot("stuck", "GTM", "blocked"),
      bot("gone", "GTM", "offline"),
      bot("sleepy", "Ops", "idle", 200),
      bot("fresh", "Ops", "idle", 5),
    ];
    const world = buildWorld(groupsOf(bots));
    const sim = new WorldSim(world);
    sim.motion = false;
    sim.freeTime = true;
    sim.sync(bots, now);
    const places = sim.places();
    expect(places.get("busy")).toBe("desk");
    expect(places.get("asking")).toBe("desk");
    expect(places.get("stuck")).toBe("desk");
    expect(places.get("sleepy")).toBe("smoke");
    expect(places.get("fresh")).toBe("smoke");
    expect(places.get("gone")).toBe("away");
  });
});

describe("groupBots", () => {
  const a = bot("a", "Chats", "idle");
  const b = bot("b", "Chats", "working");
  const c = bot("c", "Tasks", "idle", 0, "schedule");

  it("builds the same layout whatever order the bots arrive in", () => {
    expect(layoutKeyOf(groupBots([b, a, c]))).toBe(
      layoutKeyOf(groupBots([a, b, c])),
    );
  });

  it("matches each bot to its station kind", () => {
    const groups = groupBots([a, c]);
    expect(groups[0]?.members[0]).toEqual({ id: "a", kind: "desk" });
    expect(groups[1]?.members[0]).toEqual({ id: "c", kind: "cabinet" });
  });

  it("names the agent a task belongs to as the cabinet's owner", () => {
    const task = {
      ...bot("task", "Chats", "idle", 0, "schedule"),
      belongsTo: { id: "a", name: "A" },
    };
    const [group] = groupBots([a, task]);
    expect(group?.members).toEqual([
      { id: "a", kind: "desk" },
      { id: "task", kind: "cabinet", owner: "a" },
    ]);
  });
});

describe("status effects", () => {
  it("maps a status change to its effect", () => {
    expect(transitionEffect(undefined, "waiting")).toBeNull();
    expect(transitionEffect("working", "working")).toBeNull();
    expect(transitionEffect("working", "idle")).toBe("done");
    expect(transitionEffect("idle", "waiting")).toBe("ping");
    expect(transitionEffect("working", "blocked")).toBe("alert");
    expect(transitionEffect("idle", "working")).toBeNull();
    expect(transitionEffect("working", "offline")).toBeNull();
  });

  it("marks a bot that just finished and clears the mark later", () => {
    const before = [
      bot("busy", "GTM", "working"),
      bot("file", "GTM", "idle", 0, "schedule"),
    ];
    const world = buildWorld(groupsOf(before));
    const sim = new WorldSim(world);
    sim.motion = false;
    sim.sync(before, now);
    expect(sim.effects.size).toBe(0);
    expect(sim.busy(now)).toBe(false);

    const after = [
      bot("busy", "GTM", "idle"),
      bot("file", "GTM", "blocked", 0, "schedule"),
    ];
    sim.sync(after, now + 1000);
    expect(sim.effects.get("busy")?.kind).toBe("done");
    expect(sim.effects.get("file")?.kind).toBe("alert");
    expect(sim.busy(now + 1500)).toBe(true);

    sim.sync(after, now + 1000 + EFFECT_MS);
    expect(sim.effects.size).toBe(0);
  });
});

describe("a rebuilt map", () => {
  it("keeps the player and the bots where they stood", () => {
    const first = [
      bot("busy", "GTM", "working"),
      bot("fresh", "Ops", "idle", 5),
    ];
    const oldSim = new WorldSim(buildWorld(groupBots(first)));
    oldSim.sync(first, now);
    const stand = buildWorld(groupBots(first)).stations.get("busy")!.stand;
    oldSim.walkPlayerTo(stand);
    for (let i = 0; i < 2000 && oldSim.player.path.length; i++) {
      oldSim.step(50, now);
    }
    const at = { x: oldSim.player.x, y: oldSim.player.y };
    const busyAt = {
      x: oldSim.actors.get("busy")!.x,
      y: oldSim.actors.get("busy")!.y,
    };

    const next = [...first, bot("extra", "Ops", "working")];
    const world = buildWorld(groupBots(next));
    const sim = new WorldSim(world);
    sim.adopt(oldSim);
    expect({ x: sim.player.x, y: sim.player.y }).toEqual(at);
    expect({ x: sim.player.x, y: sim.player.y }).not.toEqual(world.spawn.px);

    sim.sync(next, now);
    const busy = sim.actors.get("busy")!;
    expect(busy.hidden).toBe(false);
    expect(Math.hypot(busy.x - busyAt.x, busy.y - busyAt.y)).toBeLessThan(17);
    for (let i = 0; i < 4000; i++) sim.step(50, now);
    expect(sim.places().get("busy")).toBe("desk");
    expect(sim.places().get("extra")).toBe("desk");
  });
});

describe("view math", () => {
  it("caps the canvas at its pixel budget", () => {
    expect(canvasDpr(1000, 600, 1, 2)).toBe(2);
    expect(canvasDpr(1000, 600, 1, 3)).toBe(2);
    const dpr = canvasDpr(1000, 600, 3, 2);
    expect(dpr).toBeLessThan(2);
    expect(1000 * 3 * dpr * 600 * 3 * dpr).toBeLessThanOrEqual(
      MAX_CANVAS_PIXELS + 1,
    );
  });

  it("plays a replay once and stops on the last line", () => {
    expect(replayProgress(3, false, 0)).toEqual({ index: 0, done: false });
    expect(replayProgress(3, false, REPLAY_STEP_MS * 2 + 1)).toEqual({
      index: 2,
      done: false,
    });
    expect(replayProgress(3, false, REPLAY_STEP_MS * 9)).toEqual({
      index: 2,
      done: true,
    });
    expect(replayProgress(3, true, 0)).toEqual({ index: 2, done: false });
    expect(replayProgress(0, false, 0).done).toBe(true);
  });

  it("turns many small wheel deltas into one zoom step", () => {
    let carried = 0;
    let steps = 0;
    for (let i = 0; i < 10; i++) {
      const r = wheelZoom(carried, -10);
      carried = r.carried;
      steps += r.steps;
    }
    expect(steps).toBe(1);
    expect(wheelZoom(0, 100).steps).toBe(-1);
  });

  it("reads a pinch as a zoom step", () => {
    expect(pinchZoom(100, 130)).toBe(1);
    expect(pinchZoom(100, 70)).toBe(-1);
    expect(pinchZoom(100, 110)).toBe(0);
    expect(pinchZoom(0, 110)).toBe(0);
  });
});

describe("office model helpers", () => {
  it("says what a click on a bot does", () => {
    expect(clickHint(null, false)).toBe("Click for details");
    expect(clickHint({ kind: "chat", conversationId: "c" }, true)).toBe(
      "Tap for details and Open chat",
    );
    expect(
      clickHint({ kind: "schedule", jobId: "j", enabled: false }, false),
    ).toBe("Click for details, Run now or Resume");
  });

  it("finds the bots with an ask newer than the last visit", () => {
    const waiting = {
      ...bot("asking", "GTM", "waiting"),
      waitingOn: [{ item: "Approve", since: minutesAgo(1) }],
    };
    const old = {
      ...bot("old", "GTM", "waiting"),
      waitingOn: [{ item: "Approve", since: minutesAgo(90) }],
    };
    const ids = freshWaitingIds([waiting, old], now - 10 * 60_000);
    expect([...ids]).toEqual(["asking"]);
    expect(freshWaitingIds([waiting], null).size).toBe(0);
  });
});
