// What makes a chat an agent in the roster: a character (colour + shape), a
// role, standing instructions, and a heartbeat. Pure, shared with the UI.

export const AGENT_COLORS = {
  pink: "#D4537E",
  blue: "#378ADD",
  green: "#1D9E75",
  red: "#E24B4A",
  amber: "#EF9F27",
  purple: "#7F77DD",
  coral: "#D85A30",
  gray: "#888780",
} as const;
export type AgentColor = keyof typeof AGENT_COLORS;
export const AGENT_COLOR_KEYS = Object.keys(AGENT_COLORS) as [
  AgentColor,
  ...AgentColor[],
];

// The simple characters: a coloured shape with eyes.
export const AGENT_SHAPES = ["blob", "circle", "tile", "drop", "hex"] as const;
export type AgentShape = (typeof AGENT_SHAPES)[number];

// The cast: original animated character heads (drawn in agents/face.tsx).
export const AGENT_FACES = [
  { key: "pip", label: "Pip the fox" },
  { key: "mochi", label: "Mochi the panda" },
  { key: "bolt", label: "Bolt the robot" },
  { key: "zuzu", label: "Zuzu the alien" },
  { key: "otto", label: "Otto the octopus" },
  { key: "pebble", label: "Pebble the penguin" },
  { key: "lily", label: "Lily the frog" },
  { key: "bruno", label: "Bruno the bear" },
  { key: "miso", label: "Miso the cat" },
  { key: "biscuit", label: "Biscuit the dog" },
  { key: "clover", label: "Clover the bunny" },
  { key: "ember", label: "Ember the dragon" },
  { key: "nova", label: "Nova the unicorn" },
  { key: "koko", label: "Koko the koala" },
  { key: "axel", label: "Axel the axolotl" },
  { key: "prickle", label: "Prickle the cactus" },
  { key: "luna", label: "Luna the moon" },
  { key: "drift", label: "Drift the cloud" },
  { key: "gourdy", label: "Gourdy the pumpkin" },
  { key: "saffron", label: "Saffron the tiger" },
  { key: "nori", label: "Nori the narwhal" },
  { key: "honey", label: "Honey the bee" },
  { key: "mellow", label: "Mellow the sloth" },
  { key: "sunny", label: "Sunny the lion" },
] as const;
export type AgentFace = (typeof AGENT_FACES)[number]["key"];
// The painted characters: pictures the avatar engine brings to life
// (agents/portraits.ts).
export const AGENT_PORTRAITS = [
  { key: "captain-pip", label: "Captain Pip" },
  { key: "queen-lumi", label: "Queen Lumi" },
  { key: "professor-bloop", label: "Professor Bloop" },
  { key: "zippa", label: "Zippa" },
  { key: "mossy", label: "Mossy" },
  { key: "grumblor", label: "Grumblor" },
] as const;
export type AgentPortrait = (typeof AGENT_PORTRAITS)[number]["key"];
// What a new agent looks like until someone picks.
export const DEFAULT_AGENT_LOOK = "face:pip";

// What an owl can wear. An agent's look is stored in one string
// (Conversation.agentShape): "face:<key>" for one of the cast,
// "portrait:<key>" for a painted character, a comma-separated outfit for an owl, "blob:<shape>" for a simple character,
// or "icon:<key>" for one of the app's existing avatar icons.
export const AGENT_OUTFITS = [
  { key: "tophat", label: "Top hat", group: "head" },
  { key: "cap", label: "Cap", group: "head" },
  { key: "monocle", label: "Monocle", group: "eye" },
  { key: "jacket", label: "Jacket", group: "body" },
  { key: "suit", label: "Suit and tie", group: "body" },
  { key: "chain", label: "Gold chain", group: "neck" },
  { key: "grill", label: "Gold teeth", group: "mouth" },
  { key: "cane", label: "Cane", group: "hand" },
] as const;
export type AgentOutfit = (typeof AGENT_OUTFITS)[number]["key"];

const FACE_PREFIX = "face:";
const PORTRAIT_PREFIX = "portrait:";
const ICON_PREFIX = "icon:";
const BLOB_PREFIX = "blob:";
const CUSTOM_PREFIX = "custom:";
const CUSTOM_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ICON_KEY = /^[a-z0-9-]{1,60}$/;

export type AgentLook =
  | { kind: "face"; key: AgentFace }
  | { kind: "portrait"; key: AgentPortrait }
  // A picture the user uploaded (a CustomAvatar row), by its id.
  | { kind: "custom"; id: string }
  | { kind: "owl"; outfit: AgentOutfit[] }
  | { kind: "blob"; shape: AgentShape }
  | { kind: "icon"; key: string };

export function agentColor(key: string | null | undefined): string {
  return AGENT_COLORS[(key ?? "") as AgentColor] ?? AGENT_COLORS.gray;
}

// A bare shape name is how an early version stored a simple character.
// Anything unrecognised is a plain owl.
export function parseAgentLook(value: string | null | undefined): AgentLook {
  const raw = value?.trim() ?? "";
  if (raw.startsWith(FACE_PREFIX)) {
    const key = raw.slice(FACE_PREFIX.length);
    const face = AGENT_FACES.find((item) => item.key === key);
    if (face) return { kind: "face", key: face.key };
  }
  if (raw.startsWith(PORTRAIT_PREFIX)) {
    const key = raw.slice(PORTRAIT_PREFIX.length);
    const portrait = AGENT_PORTRAITS.find((item) => item.key === key);
    if (portrait) return { kind: "portrait", key: portrait.key };
  }
  if (raw.startsWith(CUSTOM_PREFIX)) {
    const id = raw.slice(CUSTOM_PREFIX.length);
    if (CUSTOM_ID.test(id)) return { kind: "custom", id };
  }
  if (raw.startsWith(ICON_PREFIX)) {
    const key = raw.slice(ICON_PREFIX.length);
    if (ICON_KEY.test(key)) return { kind: "icon", key };
  }
  const shapeKey = raw.startsWith(BLOB_PREFIX)
    ? raw.slice(BLOB_PREFIX.length)
    : raw;
  const shape = AGENT_SHAPES.find((item) => item === shapeKey);
  if (shape) return { kind: "blob", shape };
  const wanted = new Set(raw.split(","));
  return {
    kind: "owl",
    outfit: AGENT_OUTFITS.filter((item) => wanted.has(item.key)).map(
      (item) => item.key,
    ),
  };
}

export function formatAgentLook(look: AgentLook): string {
  if (look.kind === "face") return `${FACE_PREFIX}${look.key}`;
  if (look.kind === "portrait") return `${PORTRAIT_PREFIX}${look.key}`;
  if (look.kind === "custom") return `${CUSTOM_PREFIX}${look.id}`;
  if (look.kind === "icon") return `${ICON_PREFIX}${look.key}`;
  if (look.kind === "blob") return `${BLOB_PREFIX}${look.shape}`;
  return look.outfit.join(",");
}

// Put a piece on or take it off. One piece per group: a top hat replaces a
// cap, a suit replaces a jacket.
export function toggleOutfit(
  outfit: AgentOutfit[],
  key: AgentOutfit,
): AgentOutfit[] {
  if (outfit.includes(key)) return outfit.filter((item) => item !== key);
  const group = AGENT_OUTFITS.find((item) => item.key === key)?.group;
  const kept = outfit.filter(
    (item) => AGENT_OUTFITS.find((o) => o.key === item)?.group !== group,
  );
  return AGENT_OUTFITS.filter(
    (item) => item.key === key || kept.includes(item.key),
  ).map((item) => item.key);
}

// "Lena · EA" when there is a role, else the name alone.
export function agentLabel(name: string, role: string | null | undefined) {
  const trimmed = role?.trim();
  return trimmed ? `${name} · ${trimmed}` : name;
}

export const HEARTBEAT_JOB_KIND = "agent_heartbeat";
// Hourly on the hour, 8am to 5pm, Monday to Friday, in the agent's timezone.
export const DEFAULT_HEARTBEAT_EXPRESSION = "0 8-17 * * 1-5";
// What a heartbeat replies when nothing needs the user. Such a reply is
// hidden, so quiet checks don't fill the agent's thread.
export const HEARTBEAT_OK = "HEARTBEAT_OK";

export function isQuietHeartbeat(reply: string): boolean {
  return reply.trim().replace(/[.!\s]+$/, "") === HEARTBEAT_OK;
}

export function buildHeartbeatPrompt(agent: {
  name: string;
  role: string | null;
  instructions: string | null;
  // Titles already waiting in the user's inbox from this agent.
  openFlags?: string[];
}): string {
  const open = agent.openFlags ?? [];
  return [
    `<agent-heartbeat>`,
    `This is your own periodic check as ${agentLabel(agent.name, agent.role)}. Nobody asked for it and the user is not here.`,
    agent.instructions?.trim()
      ? `Your standing instructions:\n${agent.instructions.trim()}`
      : `You have no standing instructions yet, so check only what your recent work in this thread says you are responsible for.`,
    `Look at what you are responsible for using your read tools and memory. You may prepare drafts. You cannot send, post, schedule, save or delete anything in a heartbeat.`,
    open.length > 0
      ? `Already waiting on the user from you (don't flag these again):\n${open.map((title) => `- ${title}`).join("\n")}`
      : null,
    `For each thing that needs the user (a decision, an approval, a reply only they can give, something that broke), call flag_for_user once with a short title and the detail they need. Don't flag something you already flagged that is still open, and don't flag routine status.`,
    `If nothing needs the user, reply with exactly ${HEARTBEAT_OK} and nothing else: no greeting, no comment, no emoji, whatever your voice. If you flagged something, reply with one or two sentences saying what you found.`,
    `</agent-heartbeat>`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
