// Compiles every .px sprite under office-art/src into the atlas the Bot
// Office draws from. Adapted from Oddboro's packages/sprites/scripts/compile.ts
// (Apache-2.0, see ../README.md): same parser and packing, but it writes a
// compact frame table for a plain canvas instead of a PixiJS spritesheet.
//
//   pnpm office:art                    atlas.png + the frame table
//   pnpm office:art --preview <dir>    also 4x previews of every sprite
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hasEmissive,
  offPalette,
  parsePx,
  PxError,
  renderFrame,
  spriteMeta,
  type Palette,
  type SpriteDef
} from '../src/px.ts';
import {
  checkerboard,
  createImage,
  drawImage,
  encodePng,
  extrude,
  scaleImage,
  type Image
} from '../src/png.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = join(ROOT, '..');
const SRC = join(ROOT, 'src');
const OFFICE = join(REPO, 'src/app/(authenticated)/dashboard/office/_components');

const args = process.argv.slice(2);
const previewDir = args.includes('--preview') ? args[args.indexOf('--preview') + 1] : undefined;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p);
    return p.endsWith('.px') ? [p] : [];
  });
}

const palette = JSON.parse(readFileSync(join(SRC, 'palette.json'), 'utf8')) as Palette;
for (const file of readdirSync(join(SRC, 'palettes')).sort()) {
  if (!file.endsWith('.json')) continue;
  const ext = JSON.parse(readFileSync(join(SRC, 'palettes', file), 'utf8')) as Palette;
  for (const [key, color] of Object.entries(ext.colors)) {
    if (palette.colors[key]) throw new Error(`palettes/${file}: key "${key}" is already taken`);
    palette.colors[key] = color;
  }
}

const sprites = new Map<string, SpriteDef>();
const errors: string[] = [];
for (const file of walk(SRC).sort()) {
  const rel = relative(ROOT, file);
  try {
    const def = parsePx(readFileSync(file, 'utf8'), rel, palette);
    if (sprites.has(def.name)) errors.push(`${rel}: sprite "${def.name}" is defined twice`);
    else sprites.set(def.name, def);
  } catch (e) {
    if (e instanceof PxError) errors.push(e.message);
    else throw e;
  }
}
if (errors.length) {
  console.error(`${errors.length} sprite error(s):\n` + errors.map((e) => `  ${e}`).join('\n'));
  process.exit(1);
}

type Cell = { key: string; img: Image };
const unlit = offPalette(palette);
const cells: Cell[] = [];
for (const def of sprites.values()) {
  const glow = hasEmissive(def, palette);
  const hasOffFrame = def.frames.some((f) => f.name === 'off');
  for (const v of [undefined, ...def.variants]) {
    for (const f of def.frames) {
      const key = v ? `${def.name}@${v.name}/${f.name}` : `${def.name}/${f.name}`;
      cells.push({ key, img: renderFrame(def, f, palette, v?.map) });
      // Switched off: every glowing pixel in its off colour.
      if (glow && !hasOffFrame)
        cells.push({ key: `${key}~off`, img: renderFrame(def, f, unlit, v?.map) });
    }
  }
}

// Shelf packing with a 2px gutter filled from each frame's edge pixels, so
// no seam shows between tiles at fractional zoom.
const PAD = 2;
const area = cells.reduce((n, c) => n + (c.img.width + PAD) * (c.img.height + PAD), 0);
let atlasW = 256;
while (atlasW * atlasW < area * 1.3) atlasW *= 2;
const sorted = [...cells].sort((a, b) => b.img.height - a.img.height);
const frames: Record<string, [number, number, number, number]> = {};
let x = PAD;
let y = PAD;
let shelf = 0;
for (const c of sorted) {
  if (x + c.img.width + PAD > atlasW) {
    x = PAD;
    y += shelf + PAD;
    shelf = 0;
  }
  frames[c.key] = [x, y, c.img.width, c.img.height];
  x += c.img.width + PAD;
  shelf = Math.max(shelf, c.img.height);
}
const atlasH = y + shelf + PAD;
const atlas = createImage(atlasW, atlasH);
for (const c of cells) {
  const [fx, fy] = frames[c.key]!;
  drawImage(atlas, c.img, fx, fy);
  extrude(atlas, fx, fy, c.img.width, c.img.height);
}

// What the canvas needs to place a sprite: where its picture sits over its
// footprint, its frame names and its lights.
const table = Object.fromEntries(
  [...sprites.values()].map((d) => {
    const m = spriteMeta(d, palette);
    return [
      d.name,
      {
        o: m.origin,
        f: m.frames,
        ...(m.fps ? { fps: m.fps } : {}),
        ...(m.lights.length
          ? { l: m.lights.map((l) => [l.x, l.y, l.radius, l.color, l.intensity]) }
          : {})
      }
    ];
  })
);

mkdirSync(join(REPO, 'public/office'), { recursive: true });
writeFileSync(join(REPO, 'public/office/atlas.png'), encodePng(atlas));
const sortKeys = <T,>(o: Record<string, T>) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(
  join(OFFICE, 'office-atlas.json'),
  JSON.stringify({ w: atlasW, h: atlasH, frames: sortKeys(frames), sprites: sortKeys(table) }) + '\n'
);

if (previewDir) {
  mkdirSync(previewDir, { recursive: true });
  for (const def of sprites.values()) {
    const rows = [undefined, ...def.variants];
    const w = def.frames.length * (def.width + 2) + 2;
    const h = rows.length * (def.height + 2) + 2;
    const sheet = checkerboard(w, h, 4);
    rows.forEach((v, r) => {
      def.frames.forEach((f, i) => {
        drawImage(
          sheet,
          renderFrame(def, f, palette, v?.map),
          2 + i * (def.width + 2),
          2 + r * (def.height + 2)
        );
      });
    });
    writeFileSync(join(previewDir, `${def.name}.png`), encodePng(scaleImage(sheet, 4)));
  }
}

console.log(`${sprites.size} sprites, ${cells.length} frames, atlas ${atlasW}x${atlasH}`);
