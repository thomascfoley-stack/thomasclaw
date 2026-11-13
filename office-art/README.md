# office-art

The Bot Office's pixel art, as text. Every sprite is a `.px` file under
`src/`: one character per pixel, every colour from `src/palette.json`.
`pnpm office:art` compiles them into `public/office/atlas.png` and the frame
table `src/app/(authenticated)/dashboard/office/_components/office-atlas.json`,
which `atlas.ts` in that folder draws from. Run it after changing any `.px`
file and commit both outputs.

This folder is its own island: it is excluded from the root `tsconfig.json`
and ESLint, and has no dependencies beyond Node.

## Where the art comes from

Almost all of it is from [Oddboro](https://github.com/New-Altitude/Oddboro)
by New Altitude, Inc., copied at commit
`75731c84e2465d9333ca1effc1ed3e0bff3536c9` (2026-11-10) from
`packages/sprites/`, under the Apache License 2.0. `LICENSE` is that licence
and `NOTICE` is Oddboro's notice. Oddboro's music is not licensed and none
of it is here. The licence grants no rights to the Oddboro name, so the
three sprites that spell it (`lobby-sign`, `street-front-door`,
`street-bus-shelter`) were left out.

What changed from the original:

- `src/px.ts`, `src/png.ts`: unchanged.
- `src/palette.json`: the palette's `name` only.
- `src/tiles/`, `src/props/`, `src/fx/`, `src/characters/staff*.px`,
  `src/palettes/`: unchanged, minus the sprites not copied (the three above,
  the gym and mail room, the bus, car and shop window, and the portraits).
- `scripts/build.ts`: adapted from `scripts/compile.ts`. Same parsing and
  packing; it writes a compact frame table for a plain canvas instead of a
  PixiJS spritesheet, and drops the emissive-only frames.
- `src/hydrabot/`: new sprites drawn for HydraSpace in the same palette and
  style (bed, server rack, bathroom stall and sink, dumpster), and
  `task-cabinet`, which is Oddboro's `filing-cabinet` with an added
  open-drawer frame.

## Drawing something new

The file format and the style rules are Oddboro's: see `FORMAT.md` and
`ART.md` in `packages/sprites/` of their repository. In short: 16 by 16
tiles, a full `k` outline on every object, light from the upper left, and
no colour that is not already in the palette. Put new sprites in
`src/hydrabot/` and say in the file's first comment what they are for.
