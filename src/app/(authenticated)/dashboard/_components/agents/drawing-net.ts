// Our own small network for drawings, animals and creatures. For every cell of
// a 96 by 96 grid over a picture it says how surely that is part of a head, an
// eye, a mouth and so on. It has only ever seen faces that a program drew, and
// is small enough for plain code: about a tenth of a second a look.

// The side of the square picture it looks at, and of the grids it answers on.
export const LOOK = 192;
export const CELLS = 96;
export const COARSE = 24;

// What each of the 96 by 96 layers tells.
export const LAYERS = {
  head: 0,
  eye: 1,
  mouth: 2,
  nose: 3,
  ear: 4,
  hair: 5,
  hand: 6,
  eyeMiddle: 7,
} as const;

export interface Answer {
  // Layer after layer of CELLS * CELLS, each 0 to 1.
  parts: Float32Array;
  // COARSE * COARSE: how near a cell is to the middle of a head, 0 to 1, then
  // how far the head reaches from there to the left, up, right and down, in
  // fractions of the picture.
  heads: Float32Array;
  // Whether there is a face at all, 0 to 1.
  face: number;
}

// How many channels each size of grid has, and how many blocks work on it.
const [A, B, D, E] = [16, 40, 76, 120];
const [NB, ND, NE] = [3, 4, 4];
const G = 48;
const OUT = 8;

interface Layer {
  // Per output, then per input, then row by row of the kernel.
  weights: Float32Array;
  bias: Float32Array;
}

interface Block {
  wide: Layer;
  open: Layer;
  shut: Layer;
}

export interface Net {
  stem: Layer;
  down1: Layer;
  blocks2: Block[];
  down2: [Layer, Layer];
  blocks3: Block[];
  down3: [Layer, Layer];
  blocks4: Block[];
  all1: Layer;
  all2: Layer;
  face: Layer;
  up3: Layer;
  join3: Block;
  up2: Layer;
  join2: Block;
  up1: Layer;
  join1: Layer;
  out: Layer;
  heads: Layer;
}

// Unpacks the weights file: for every layer in turn its biases, the size of
// one step for each output, then the weights as whole numbers of steps.
export function readNet(file: ArrayBuffer): Net {
  let at = 0;
  const floats = (count: number) => {
    const values = new Float32Array(file.slice(at, at + count * 4));
    at += count * 4;
    return values;
  };
  const layer = (outs: number, each: number): Layer => {
    const bias = floats(outs);
    const step = floats(outs);
    const whole = new Int8Array(file, at, outs * each);
    at += outs * each;
    // The next layer's numbers start on a multiple of four.
    at += (4 - (at % 4)) % 4;
    const weights = Float32Array.from(
      whole,
      (value, i) => value * step[Math.floor(i / each)]!,
    );
    return { weights, bias };
  };
  const block = (c: number, k: number): Block => ({
    wide: layer(c, k * k),
    open: layer(2 * c, c),
    shut: layer(c, 2 * c),
  });
  const blocks = (count: number, c: number, k: number) =>
    Array.from({ length: count }, () => block(c, k));
  const net: Net = {
    stem: layer(A, 3 * 9),
    down1: layer(B, A * 9),
    blocks2: blocks(NB, B, 3),
    down2: [layer(B, 9), layer(D, B)],
    blocks3: blocks(ND, D, 5),
    down3: [layer(D, 9), layer(E, D)],
    blocks4: blocks(NE, E, 7),
    all1: layer(G, E),
    all2: layer(E, G),
    face: layer(1, G),
    up3: layer(D, E),
    join3: block(D, 5),
    up2: layer(B, D),
    join2: block(B, 3),
    up1: layer(A, B),
    join1: layer(A, A * 9),
    out: layer(OUT, A),
    heads: layer(5, D),
  };
  if (at !== file.byteLength) throw new Error("Not the weights of this net");
  return net;
}

const nets = new Map<string, Promise<Net>>();

// Fetches a weights file once; a failed download is tried again the next time.
export function loadNet(url: string): Promise<Net> {
  const had = nets.get(url);
  if (had) return had;
  const next = fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`${url} couldn't be loaded`);
    return readNet(await response.arrayBuffer());
  });
  nets.set(url, next);
  next.catch(() => nets.delete(url));
  return next;
}

type Grid = Float32Array;

// Mixes the channels of each cell: the bulk of the work, so it takes four
// channels to four others at a time.
function mix(x: Grid, ins: number, cells: number, layer: Layer, relu: boolean) {
  const outs = layer.bias.length;
  const { weights: w, bias } = layer;
  const out = new Float32Array(outs * cells);
  for (let o = 0; o < outs; o += 1)
    out.fill(bias[o]!, o * cells, (o + 1) * cells);
  const outs4 = outs - (outs % 4);
  const ins4 = ins - (ins % 4);
  for (let o = 0; o < outs4; o += 4) {
    const t0 = o * cells;
    const t1 = t0 + cells;
    const t2 = t1 + cells;
    const t3 = t2 + cells;
    for (let c = 0; c < ins4; c += 4) {
      const a = o * ins + c;
      const b = a + ins;
      const d = b + ins;
      const e = d + ins;
      const [a0, a1, a2, a3] = [w[a]!, w[a + 1]!, w[a + 2]!, w[a + 3]!];
      const [b0, b1, b2, b3] = [w[b]!, w[b + 1]!, w[b + 2]!, w[b + 3]!];
      const [d0, d1, d2, d3] = [w[d]!, w[d + 1]!, w[d + 2]!, w[d + 3]!];
      const [e0, e1, e2, e3] = [w[e]!, w[e + 1]!, w[e + 2]!, w[e + 3]!];
      const p0 = c * cells;
      const p1 = p0 + cells;
      const p2 = p1 + cells;
      const p3 = p2 + cells;
      for (let i = 0; i < cells; i += 1) {
        const x0 = x[p0 + i]!;
        const x1 = x[p1 + i]!;
        const x2 = x[p2 + i]!;
        const x3 = x[p3 + i]!;
        out[t0 + i]! += a0 * x0 + a1 * x1 + a2 * x2 + a3 * x3;
        out[t1 + i]! += b0 * x0 + b1 * x1 + b2 * x2 + b3 * x3;
        out[t2 + i]! += d0 * x0 + d1 * x1 + d2 * x2 + d3 * x3;
        out[t3 + i]! += e0 * x0 + e1 * x1 + e2 * x2 + e3 * x3;
      }
    }
  }
  // What doesn't come in fours.
  for (let o = 0; o < outs; o += 1) {
    for (let c = o < outs4 ? ins4 : 0; c < ins; c += 1) {
      const v = w[o * ins + c]!;
      const from = c * cells;
      const to = o * cells;
      for (let i = 0; i < cells; i += 1) out[to + i]! += v * x[from + i]!;
    }
  }
  if (relu) for (let i = 0; i < out.length; i += 1) if (out[i]! < 0) out[i] = 0;
  return out;
}

// One channel with a border of nothing around it.
function bordered(x: Grid, from: number, side: number, edge: number, to: Grid) {
  const wide = side + 2 * edge;
  for (let y = 0; y < side; y += 1) {
    const row = (y + edge) * wide + edge;
    for (let i = 0; i < side; i += 1) to[row + i] = x[from + y * side + i]!;
  }
}

// Looks around each cell, in each channel by itself (`own`) or in all of them.
function look(
  x: Grid,
  ins: number,
  side: number,
  layer: Layer,
  { k, stride = 1, own, relu }: LookAround,
) {
  const outs = layer.bias.length;
  const { weights: w, bias } = layer;
  const edge = k >> 1;
  const wide = side + 2 * edge;
  const small = side / stride;
  const out = new Float32Array(outs * small * small);
  for (let o = 0; o < outs; o += 1) {
    out.fill(bias[o]!, o * small * small, (o + 1) * small * small);
  }
  const pad = new Float32Array(wide * wide);
  for (let c = 0; c < ins; c += 1) {
    bordered(x, c * side * side, side, edge, pad);
    for (let o = own ? c : 0; o < (own ? c + 1 : outs); o += 1) {
      const kernel = (own ? o : o * ins + c) * k * k;
      for (let row = 0; row < k; row += 1) {
        const at = kernel + row * k;
        const w0 = w[at]!;
        const w1 = w[at + 1]!;
        const w2 = w[at + 2]!;
        const w3 = k > 3 ? w[at + 3]! : 0;
        const w4 = k > 3 ? w[at + 4]! : 0;
        const w5 = k > 5 ? w[at + 5]! : 0;
        const w6 = k > 5 ? w[at + 6]! : 0;
        for (let y = 0; y < small; y += 1) {
          let from = (y * stride + row) * wide;
          let to = (o * small + y) * small;
          const end = to + small;
          if (k === 3) {
            for (; to < end; to += 1, from += stride)
              out[to]! +=
                w0 * pad[from]! + w1 * pad[from + 1]! + w2 * pad[from + 2]!;
          } else if (k === 5) {
            for (; to < end; to += 1, from += stride)
              out[to]! +=
                w0 * pad[from]! +
                w1 * pad[from + 1]! +
                w2 * pad[from + 2]! +
                w3 * pad[from + 3]! +
                w4 * pad[from + 4]!;
          } else {
            for (; to < end; to += 1, from += stride)
              out[to]! +=
                w0 * pad[from]! +
                w1 * pad[from + 1]! +
                w2 * pad[from + 2]! +
                w3 * pad[from + 3]! +
                w4 * pad[from + 4]! +
                w5 * pad[from + 5]! +
                w6 * pad[from + 6]!;
          }
        }
      }
    }
  }
  if (relu) for (let i = 0; i < out.length; i += 1) if (out[i]! < 0) out[i] = 0;
  return out;
}
interface LookAround {
  k: 3 | 5 | 7;
  stride?: 1 | 2;
  own: boolean;
  relu: boolean;
}

function add(x: Grid, y: Grid) {
  for (let i = 0; i < x.length; i += 1) x[i]! += y[i]!;
  return x;
}

function work(x: Grid, c: number, side: number, block: Block, k: 3 | 5 | 7) {
  const cells = side * side;
  const seen = look(x, c, side, block.wide, { k, own: true, relu: false });
  const open = mix(seen, c, cells, block.open, true);
  return add(mix(open, 2 * c, cells, block.shut, false), x);
}

// Each cell becomes two by two.
function doubled(x: Grid, c: number, side: number) {
  const out = new Float32Array(c * 4 * side * side);
  for (let i = 0; i < c; i += 1) {
    for (let y = 0; y < 2 * side; y += 1) {
      const from = (i * side + (y >> 1)) * side;
      const to = (i * 2 * side + y) * 2 * side;
      for (let j = 0; j < 2 * side; j += 1) out[to + j] = x[from + (j >> 1)]!;
    }
  }
  return out;
}

const sure = (value: number) => 1 / (1 + Math.exp(-value));

// `x` is the picture as three layers (red, green, blue) of LOOK * LOOK, each
// from -1 to 1.
export function runNet(net: Net, x: Float32Array): Answer {
  const whole = { k: 3, stride: 2, own: false, relu: true } as const;
  const halve = { k: 3, stride: 2, own: true, relu: false } as const;
  const x1 = look(x, 3, 192, net.stem, whole);
  let x2: Grid = look(x1, A, 96, net.down1, whole);
  for (const block of net.blocks2) x2 = work(x2, B, 48, block, 3);
  let x3: Grid = mix(
    look(x2, B, 48, net.down2[0], halve),
    B,
    576,
    net.down2[1],
    false,
  );
  for (const block of net.blocks3) x3 = work(x3, D, 24, block, 5);
  let x4: Grid = mix(
    look(x3, D, 24, net.down3[0], halve),
    D,
    144,
    net.down3[1],
    false,
  );
  for (const block of net.blocks4) x4 = work(x4, E, 12, block, 7);

  // What the picture is as a whole goes to every cell.
  const mean = new Float32Array(E);
  for (let i = 0; i < x4.length; i += 1)
    mean[Math.floor(i / 144)]! += x4[i]! / 144;
  const all = mix(mean, E, 1, net.all1, true);
  const told = mix(all, G, 1, net.all2, false);
  for (let i = 0; i < x4.length; i += 1) x4[i]! += told[Math.floor(i / 144)]!;

  let y3: Grid = add(doubled(mix(x4, E, 144, net.up3, false), D, 12), x3);
  y3 = work(y3, D, 24, net.join3, 5);
  let y2: Grid = add(doubled(mix(y3, D, 576, net.up2, false), B, 24), x2);
  y2 = work(y2, B, 48, net.join2, 3);
  let y1: Grid = add(doubled(mix(y2, B, 2304, net.up1, false), A, 48), x1);
  y1 = look(y1, A, 96, net.join1, { k: 3, own: false, relu: true });

  const parts = mix(y1, A, 9216, net.out, false);
  for (let i = 0; i < parts.length; i += 1) parts[i] = sure(parts[i]!);
  const heads = mix(y3, D, 576, net.heads, false);
  for (let i = 0; i < 576; i += 1) heads[i] = sure(heads[i]!);
  // The net counts in sixths of the grid.
  for (let i = 576; i < heads.length; i += 1) heads[i]! *= 6 / COARSE;
  return { parts, heads, face: sure(mix(all, G, 1, net.face, false)[0]!) };
}
