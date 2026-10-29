#!/usr/bin/env node
// One-time import of what the Grok Bot desktop app has cached on this Mac
// into ThomasClaw's memory, through POST /api/office/memory.
//
//   node scripts/import-grok-bot-cache.mjs            # dry run: counts only
//   OFFICE_PASS=office_... node scripts/import-grok-bot-cache.mjs --send
//
// It reads only the app's transcript caches and roster (sand-client-persistence),
// never its secrets or cookies, and sends plain message text, bot-to-bot
// messages, automation events, notices and voice-call summaries. The cache
// holds each bot's most recent ~200 entries; for the rest, the Grok Bot
// itself has to push (the instructions in "Bring an agent"). Items carry
// stable ids, so running this twice, or alongside the bot's own pushes,
// replaces instead of duplicating.

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DIR = join(homedir(), "Library/Application Support/Grok Bot/sand-client-persistence");
const URL_BASE = process.env.OFFICE_URL ?? "https://www.thomasclaw.app";
const BATCH = 100;
const send = process.argv.includes("--send");

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function decodeName(file) {
  const s = file.replace(/\.blob$/, "").toUpperCase();
  let bits = "";
  for (const ch of s) {
    const v = B32.indexOf(ch);
    if (v >= 0) bits += v.toString(2).padStart(5, "0");
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes).toString("utf8");
}

const blobs = new Map();
for (const file of readdirSync(DIR)) {
  if (!file.endsWith(".blob")) continue;
  const key = decodeName(file);
  if (key.includes(".transcript.replicas.") || key.endsWith(".roster.last-roster")) {
    blobs.set(key, join(DIR, file));
  }
}

const rosterKey = [...blobs.keys()].find((k) => k.endsWith(".roster.last-roster"));
if (!rosterKey) {
  console.error("No Grok Bot roster cache found. Is the app installed and signed in?");
  process.exit(1);
}
const roster = new Map(
  JSON.parse(readFileSync(blobs.get(rosterKey), "utf8")).value.rows.map((r) => [
    r.id,
    { name: r.name || r.title || r.id, isGroup: !!r.isGroup },
  ]),
);

const iso = (ms) => (typeof ms === "number" ? new Date(ms).toISOString() : undefined);
const items = [];
const perRoom = new Map();
for (const [key, path] of blobs) {
  const match = key.match(/\.transcript\.replicas\.([0-9a-f-]{36})$/);
  if (!match) continue;
  const uuid = match[1];
  const room = roster.get(uuid);
  if (!room) continue;
  const entries = JSON.parse(readFileSync(path, "utf8")).value?.entries ?? [];
  for (const e of entries) {
    const id = `${uuid}:${e.id}`;
    const at = iso(e.timestampMs);
    let item = null;
    if (e.kind === "message" && e.content) {
      item = {
        bot: room.name,
        author: e.role === "user" ? "Thomas" : room.name,
        kind: "message",
        text: e.content,
      };
    } else if (e.kind === "send-message" && e.message?.content) {
      item = {
        bot: e.author?.name || room.name,
        author: e.author?.name || room.name,
        kind: "message",
        text: e.message.content,
      };
    } else if (e.kind === "event" && e.event) {
      const name = e.event.automationName || e.event.type;
      item = {
        bot: room.name,
        kind: "routine",
        text: `Routine "${name}": ${e.event.type ?? "event"}${e.event.action ? ` (${e.event.action})` : ""}`,
      };
    } else if (e.kind === "notice" && e.text) {
      item = { bot: room.name, kind: "note", text: e.text };
    } else if (e.kind === "user-attachment" && e.file_name) {
      item = {
        bot: room.name,
        author: "Thomas",
        kind: "document",
        text: `Attached ${e.file_name}${e.width ? ` (${e.width}x${e.height})` : ""}`,
      };
    } else if (e.kind === "voice-call" && e.call) {
      const mins = Math.round((e.call.durationMs ?? 0) / 600) / 100;
      item = {
        bot: room.name,
        author: "Thomas",
        kind: "note",
        text: `Voice call with ${room.name}: ${e.call.turnCount ?? 0} turns, ${mins} minutes`,
      };
    }
    if (!item) continue;
    items.push({ id, room: room.isGroup ? room.name : undefined, at, ...item });
    perRoom.set(room.name, (perRoom.get(room.name) ?? 0) + 1);
  }
}

items.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
console.log(`${items.length} items from ${perRoom.size} bots and rooms:`);
for (const [name, n] of [...perRoom].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${name}`);

if (!send) {
  console.log("\nDry run: nothing was sent. Add --send with OFFICE_PASS set to import.");
  process.exit(0);
}

const pass = process.env.OFFICE_PASS;
if (!pass?.startsWith("office_")) {
  console.error("Set OFFICE_PASS to an agent pass (Bot Office > Bring an agent).");
  process.exit(1);
}
let accepted = 0;
let dropped = 0;
for (let i = 0; i < items.length; i += BATCH) {
  const batch = items.slice(i, i + BATCH);
  const res = await fetch(`${URL_BASE}/api/office/memory`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pass}`, "Content-Type": "application/json" },
    body: JSON.stringify({ items: batch }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Batch ${i / BATCH + 1} failed (${res.status}): ${body.error ?? "unknown error"}`);
    process.exit(1);
  }
  accepted += body.accepted ?? 0;
  dropped += body.dropped ?? 0;
  console.log(`  sent ${Math.min(i + BATCH, items.length)} / ${items.length}`);
}
console.log(`Done: ${accepted} accepted, ${dropped} dropped. HydraDB indexes them in the background; the Agents card counts them as they land.`);
