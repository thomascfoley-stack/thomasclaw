// Runs the small .tflite networks of known-face-nets.ts in plain JavaScript: no WebAssembly, no graphics card, no eval, the same
// numbers in every browser. It knows just the operators those files have.

type Floats = Float32Array;

interface Tensor {
  shape: number[];
  type: number;
  buffer: number;
  sparse: boolean;
}

interface Op {
  name: string;
  ins: number[];
  outs: number[];
  // Reads a number from the operator's options by its place in the schema.
  option: (id: number, kind: "int" | "byte", otherwise: number) => number;
  custom: Int32Array;
}

export interface Net {
  inputShape: number[];
  // Runs the network; the outputs in the file's own order.
  run(input: Floats): Floats[];
}

const NAMES: Record<number, string> = {
  0: "ADD",
  1: "AVERAGE_POOL_2D",
  2: "CONCATENATION",
  3: "CONV_2D",
  4: "DEPTHWISE_CONV_2D",
  6: "DEQUANTIZE",
  14: "LOGISTIC",
  17: "MAX_POOL_2D",
  18: "MUL",
  19: "RELU",
  22: "RESHAPE",
  23: "RESIZE_BILINEAR",
  34: "PAD",
  54: "PRELU",
  117: "HARD_SWISH",
};

const F32 = 0;
const F16 = 1;
const I32 = 2;

function halfToFloat(half: number) {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 31;
  const fraction = half & 1023;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? NaN : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

function readModel(file: ArrayBuffer) {
  const view = new DataView(file);
  const u32 = (at: number) => view.getUint32(at, true);
  const i32 = (at: number) => view.getInt32(at, true);
  const field = (table: number, id: number) => {
    const shape = table - i32(table);
    const at = 4 + id * 2;
    if (at >= view.getUint16(shape, true)) return 0;
    const offset = view.getUint16(shape + at, true);
    return offset ? table + offset : 0;
  };
  const follow = (at: number) => at + u32(at);
  const list = (table: number, id: number) => {
    const at = field(table, id);
    if (!at) return { length: 0, start: 0 };
    const start = follow(at);
    return { length: u32(start), start: start + 4 };
  };
  const tables = (table: number, id: number) => {
    const { length, start } = list(table, id);
    return Array.from({ length }, (_, i) => follow(start + i * 4));
  };
  const ints = (table: number, id: number) => {
    const { length, start } = list(table, id);
    return Array.from({ length }, (_, i) => i32(start + i * 4));
  };
  const text = (table: number, id: number) => {
    const { length, start } = list(table, id);
    return String.fromCharCode(...new Uint8Array(file, start, length));
  };

  const model = follow(0);
  const codes = tables(model, 1).map((code) => {
    const old = field(code, 0);
    const now = field(code, 3);
    const id = Math.max(old ? view.getInt8(old) : 0, now ? i32(now) : 0);
    return id === 32 ? text(code, 1) : (NAMES[id] ?? `operator ${id}`);
  });
  const buffers = tables(model, 4).map((buffer) => list(buffer, 0));
  const graph = tables(model, 2)[0]!;
  const tensors = tables(graph, 0).map((tensor): Tensor => {
    const type = field(tensor, 1);
    const buffer = field(tensor, 2);
    return {
      shape: ints(tensor, 0),
      type: type ? view.getInt8(type) : 0,
      buffer: buffer ? u32(buffer) : 0,
      sparse: field(tensor, 6) !== 0,
    };
  });
  const ops = tables(graph, 3).map((op): Op => {
    const code = field(op, 0);
    const options = field(op, 4) ? follow(field(op, 4)) : 0;
    const custom = list(op, 5);
    return {
      name: codes[code ? u32(code) : 0]!,
      ins: ints(op, 1),
      outs: ints(op, 2),
      option: (id, kind, otherwise) => {
        const at = options && field(options, id);
        if (!at) return otherwise;
        return kind === "int" ? i32(at) : view.getInt8(at);
      },
      custom: new Int32Array(
        file.slice(custom.start, custom.start + (custom.length & ~3)),
      ),
    };
  });

  // The numbers stored in the file for a tensor; null if it is worked out.
  const stored = (tensor: Tensor): Floats | Int32Array | null => {
    const { length, start } = buffers[tensor.buffer]!;
    if (!length) return null;
    const bytes = file.slice(start, start + length);
    if (tensor.type === F32) return new Float32Array(bytes);
    if (tensor.type === I32) return new Int32Array(bytes);
    if (tensor.type === F16) {
      return Float32Array.from(new Uint16Array(bytes), halfToFloat);
    }
    return null;
  };
  return { tensors, ops, stored, ins: ints(graph, 1), outs: ints(graph, 2) };
}

const sizeOf = (shape: number[]) => shape.reduce((a, b) => a * b, 1);

// Where a window starts and how many places it takes, the way TensorFlow
// counts them.
function windowOf(
  size: number,
  kernel: number,
  stride: number,
  dilation: number,
  same: boolean,
  out: number,
) {
  if (!same) return 0;
  const reach = (kernel - 1) * dilation + 1;
  return Math.max((out - 1) * stride + reach - size, 0) >> 1;
}

type Step = () => void;

// Each output is the sum of the inputs under it times its own weights. The
// weights are laid out four outputs at a time, so that each input is read
// once for all four.
function conv(
  input: () => Floats,
  output: () => Floats,
  weights: Floats,
  bias: Floats | null,
  [, inH, inW, inC]: number[],
  [, outH, outW, outC]: number[],
  [, kernelH, kernelW]: number[],
  strideH: number,
  strideW: number,
  padTop: number,
  padLeft: number,
  dilationH: number,
  dilationW: number,
  low: number,
  high: number,
): Step {
  const each = kernelH! * kernelW! * inC!;
  const full = outC! >> 2;
  const even = each & ~1;
  const packed = new Float32Array(full * 4 * each);
  for (let block = 0; block < full; block += 1) {
    for (let i = 0; i < each; i += 1) {
      for (let lane = 0; lane < 4; lane += 1) {
        packed[(block * each + i) * 4 + lane] =
          weights[(block * 4 + lane) * each + i]!;
      }
    }
  }
  const plain = bias ?? new Float32Array(outC!);
  const one = kernelH === 1 && kernelW === 1 && padTop === 0 && padLeft === 0;
  const patch = new Float32Array(each);
  return () => {
    const x = input();
    const y = output();
    let to = 0;
    for (let row = 0; row < outH!; row += 1) {
      for (let col = 0; col < outW!; col += 1) {
        let from: Floats = patch;
        let at = 0;
        if (one) {
          from = x;
          at = (row * strideH * inW! + col * strideW) * inC!;
        } else {
          // The window is copied out first, with zeros past the edges.
          let put = 0;
          for (let kr = 0; kr < kernelH!; kr += 1) {
            const r = row * strideH - padTop + kr * dilationH;
            for (let kc = 0; kc < kernelW!; kc += 1) {
              const c = col * strideW - padLeft + kc * dilationW;
              if (r < 0 || c < 0 || r >= inH! || c >= inW!) {
                for (let i = 0; i < inC!; i += 1) patch[put + i] = 0;
              } else {
                const start = (r * inW! + c) * inC!;
                for (let i = 0; i < inC!; i += 1)
                  patch[put + i] = x[start + i]!;
              }
              put += inC!;
            }
          }
        }
        let w = 0;
        for (let block = 0; block < full; block += 1) {
          let a = plain[block * 4]!;
          let b = plain[block * 4 + 1]!;
          let c = plain[block * 4 + 2]!;
          let d = plain[block * 4 + 3]!;
          // Two inputs a turn, which is a little faster than one by one.
          for (let i = 0; i < even; i += 2, w += 8) {
            const value = from[at + i]!;
            const next = from[at + i + 1]!;
            a += value * packed[w]! + next * packed[w + 4]!;
            b += value * packed[w + 1]! + next * packed[w + 5]!;
            c += value * packed[w + 2]! + next * packed[w + 6]!;
            d += value * packed[w + 3]! + next * packed[w + 7]!;
          }
          for (let i = even; i < each; i += 1, w += 4) {
            const value = from[at + i]!;
            a += value * packed[w]!;
            b += value * packed[w + 1]!;
            c += value * packed[w + 2]!;
            d += value * packed[w + 3]!;
          }
          y[to] = a < low ? low : a > high ? high : a;
          y[to + 1] = b < low ? low : b > high ? high : b;
          y[to + 2] = c < low ? low : c > high ? high : c;
          y[to + 3] = d < low ? low : d > high ? high : d;
          to += 4;
        }
        for (let o = full * 4; o < outC!; o += 1) {
          let a = plain[o]!;
          const start = o * each;
          for (let i = 0; i < each; i += 1) {
            a += from[at + i]! * weights[start + i]!;
          }
          y[to] = a < low ? low : a > high ? high : a;
          to += 1;
        }
      }
    }
  };
}

// Every channel on its own.
function depthwise(
  input: () => Floats,
  output: () => Floats,
  weights: Floats,
  bias: Floats | null,
  [, inH, inW, inC]: number[],
  [, outH, outW, outC]: number[],
  [, kernelH, kernelW]: number[],
  strideH: number,
  strideW: number,
  padTop: number,
  padLeft: number,
  dilationH: number,
  dilationW: number,
  low: number,
  high: number,
): Step {
  if (inC !== outC) throw new Error("Depth multipliers aren't supported");
  const plain = bias ?? new Float32Array(outC!);
  const sums = new Float32Array(outC!);
  return () => {
    const x = input();
    const y = output();
    let to = 0;
    for (let row = 0; row < outH!; row += 1) {
      const top = row * strideH - padTop;
      for (let col = 0; col < outW!; col += 1) {
        const left = col * strideW - padLeft;
        for (let i = 0; i < outC!; i += 1) sums[i] = plain[i]!;
        const inside =
          kernelW === 3 && dilationW === 1 && left >= 0 && left + 3 <= inW!;
        for (let kr = 0; kr < kernelH!; kr += 1) {
          const r = top + kr * dilationH;
          if (r < 0 || r >= inH!) continue;
          if (inside) {
            const a = (r * inW! + left) * inC!;
            const b = a + inC!;
            const c = b + inC!;
            const wa = kr * 3 * outC!;
            const wb = wa + outC!;
            const wc = wb + outC!;
            for (let i = 0; i < outC!; i += 1) {
              sums[i] =
                sums[i]! +
                x[a + i]! * weights[wa + i]! +
                x[b + i]! * weights[wb + i]! +
                x[c + i]! * weights[wc + i]!;
            }
            continue;
          }
          for (let kc = 0; kc < kernelW!; kc += 1) {
            const c = left + kc * dilationW;
            if (c < 0 || c >= inW!) continue;
            const a = (r * inW! + c) * inC!;
            const wa = (kr * kernelW! + kc) * outC!;
            for (let i = 0; i < outC!; i += 1) {
              sums[i] = sums[i]! + x[a + i]! * weights[wa + i]!;
            }
          }
        }
        for (let i = 0; i < outC!; i += 1) {
          const value = sums[i]!;
          y[to + i] = value < low ? low : value > high ? high : value;
        }
        to += outC!;
      }
    }
  };
}

// Draws each input into the output with its own weights, as far apart as the
// stride says.
function transposed(
  input: () => Floats,
  output: () => Floats,
  weights: Floats,
  bias: Floats,
  [, inH, inW, inC]: number[],
  [, outH, outW, outC]: number[],
  [, kernelH, kernelW]: number[],
  stride: number,
  same: boolean,
): Step {
  const padTop = same
    ? Math.max((inH! - 1) * stride + kernelH! - outH!, 0) >> 1
    : 0;
  const padLeft = same
    ? Math.max((inW! - 1) * stride + kernelW! - outW!, 0) >> 1
    : 0;
  return () => {
    const x = input();
    const y = output();
    for (let i = 0; i < y.length; i += 1) y[i] = bias[i % outC!]!;
    for (let row = 0; row < inH!; row += 1) {
      for (let col = 0; col < inW!; col += 1) {
        const from = (row * inW! + col) * inC!;
        for (let kr = 0; kr < kernelH!; kr += 1) {
          const r = row * stride - padTop + kr;
          if (r < 0 || r >= outH!) continue;
          for (let kc = 0; kc < kernelW!; kc += 1) {
            const c = col * stride - padLeft + kc;
            if (c < 0 || c >= outW!) continue;
            const to = (r * outW! + c) * outC!;
            for (let o = 0; o < outC!; o += 1) {
              const w = ((o * kernelH! + kr) * kernelW! + kc) * inC!;
              let sum = 0;
              for (let i = 0; i < inC!; i += 1) {
                sum += x[from + i]! * weights[w + i]!;
              }
              y[to + o] = y[to + o]! + sum;
            }
          }
        }
      }
    }
  };
}

function resize(
  input: () => Floats,
  output: () => Floats,
  [, inH, inW, channels]: number[],
  [, outH, outW]: number[],
  corners: boolean,
  centres: boolean,
): Step {
  const places = (from: number, to: number) =>
    Array.from({ length: to }, (_, i) => {
      const scale = corners && to > 1 ? (from - 1) / (to - 1) : from / to;
      const at = Math.max(0, centres ? (i + 0.5) * scale - 0.5 : i * scale);
      const low = Math.min(Math.floor(at), from - 1);
      return { low, high: Math.min(low + 1, from - 1), part: at - low };
    });
  const rows = places(inH!, outH!);
  const cols = places(inW!, outW!);
  return () => {
    const x = input();
    const y = output();
    let to = 0;
    for (const row of rows) {
      for (const col of cols) {
        const a = (row.low * inW! + col.low) * channels!;
        const b = (row.low * inW! + col.high) * channels!;
        const c = (row.high * inW! + col.low) * channels!;
        const d = (row.high * inW! + col.high) * channels!;
        for (let i = 0; i < channels!; i += 1) {
          const top = x[a + i]! + (x[b + i]! - x[a + i]!) * col.part;
          const under = x[c + i]! + (x[d + i]! - x[c + i]!) * col.part;
          y[to + i] = top + (under - top) * row.part;
        }
        to += channels!;
      }
    }
  };
}

export function loadNet(file: ArrayBuffer): Net {
  const { tensors, ops, stored, ins, outs } = readModel(file);
  const shapeOf = (t: number) => tensors[t]!.shape;
  const constants = new Map<number, Floats | Int32Array>();
  const known = (t: number) => {
    const had = constants.get(t);
    if (had) return had;
    const found = stored(tensors[t]!);
    if (found) constants.set(t, found);
    return found;
  };

  // Every result gets a place in memory that is free again after its last use.
  const last = new Map<number, number>();
  ops.forEach((op, o) => op.ins.forEach((t) => last.set(t, o)));
  outs.forEach((t) => last.set(t, Infinity));
  const places = new Map<number, Floats>();
  const free: Floats[] = [];
  const place = (t: number) => {
    const length = sizeOf(shapeOf(t));
    const fits = free
      .filter((buffer) => buffer.length >= length)
      .sort((a, b) => a.length - b.length)[0];
    if (fits && fits.length < length * 4 && last.get(t) !== Infinity) {
      free.splice(free.indexOf(fits), 1);
      places.set(t, fits.subarray(0, length));
      owner.set(t, fits);
    } else {
      const buffer = new Float32Array(length);
      places.set(t, buffer);
      owner.set(t, buffer);
    }
    return places.get(t)!;
  };
  const owner = new Map<number, Floats>();

  let given: Floats = new Float32Array(0);
  const reader = (t: number) => {
    if (t === ins[0]) return () => given;
    const constant = known(t);
    if (constant) return () => constant as Floats;
    const at = places.get(t);
    if (!at) throw new Error("A tensor is used before it is worked out");
    return () => at;
  };

  const steps: Step[] = [];
  ops.forEach((op, o) => {
    const [a, b, c] = op.ins;
    const out = op.outs[0]!;
    if (op.name === "DEQUANTIZE") {
      const value = known(a!);
      if (!value || tensors[a!]!.sparse) throw new Error("Unexpected weights");
      constants.set(out, value);
      return;
    }
    const inShape = shapeOf(a!);
    const outShape = shapeOf(out);
    const x = reader(a!);
    const target = place(out);
    const y = () => target;
    const fused = (id: number): [number, number] => {
      const kind = op.option(id, "byte", 0);
      if (kind === 0) return [-Infinity, Infinity];
      if (kind === 1) return [0, Infinity];
      if (kind === 3) return [0, 6];
      throw new Error("Unexpected activation");
    };
    const each = (change: (value: number) => number) =>
      steps.push(() => {
        const from = x();
        for (let i = 0; i < target.length; i += 1) {
          target[i] = change(from[i]!);
        }
      });

    switch (op.name) {
      case "CONV_2D":
      case "DEPTHWISE_CONV_2D": {
        const deep = op.name === "DEPTHWISE_CONV_2D";
        const weights = known(b!) as Floats;
        const bias = c === undefined || c < 0 ? null : (known(c) as Floats);
        const same = op.option(0, "byte", 0) === 0;
        const strideW = op.option(1, "int", 1);
        const strideH = op.option(2, "int", 1);
        const [low, high] = fused(deep ? 4 : 3);
        const dilationW = op.option(deep ? 5 : 4, "int", 1);
        const dilationH = op.option(deep ? 6 : 5, "int", 1);
        const kernel = shapeOf(b!);
        steps.push(
          (deep ? depthwise : conv)(
            x,
            y,
            weights,
            bias,
            inShape,
            outShape,
            kernel,
            strideH,
            strideW,
            windowOf(
              inShape[1]!,
              kernel[1]!,
              strideH,
              dilationH,
              same,
              outShape[1]!,
            ),
            windowOf(
              inShape[2]!,
              kernel[2]!,
              strideW,
              dilationW,
              same,
              outShape[2]!,
            ),
            dilationH,
            dilationW,
            low,
            high,
          ),
        );
        break;
      }
      case "ADD":
      case "MUL": {
        const other = reader(b!);
        const [low, high] = fused(0);
        const add = op.name === "ADD";
        const wide = sizeOf(shapeOf(b!)) === target.length;
        const step = sizeOf(shapeOf(b!));
        if (sizeOf(inShape) !== target.length) {
          throw new Error("Unexpected shapes");
        }
        steps.push(() => {
          const from = x();
          const with_ = other();
          for (let i = 0; i < target.length; i += 1) {
            const second = with_[wide ? i : i % step]!;
            const value = add ? from[i]! + second : from[i]! * second;
            target[i] = value < low ? low : value > high ? high : value;
          }
        });
        break;
      }
      case "RELU":
        each((value) => (value > 0 ? value : 0));
        break;
      case "LOGISTIC":
        each((value) => 1 / (1 + Math.exp(-value)));
        break;
      case "HARD_SWISH":
        each((value) => (value * Math.min(6, Math.max(0, value + 3))) / 6);
        break;
      case "PRELU": {
        const slopes = known(b!) as Floats;
        const channels = slopes.length;
        steps.push(() => {
          const from = x();
          for (let i = 0; i < target.length; i += channels) {
            for (let k = 0; k < channels; k += 1) {
              const value = from[i + k]!;
              target[i + k] = value < 0 ? value * slopes[k]! : value;
            }
          }
        });
        break;
      }
      case "PAD": {
        // Before and after, for each of the four axes.
        const pads = known(b!) as Int32Array;
        const [top, left, before] = [pads[2]!, pads[4]!, pads[6]!];
        const [, inH, inW, inC] = inShape;
        const [, , outW, outC] = outShape;
        steps.push(() => {
          const from = x();
          target.fill(0);
          for (let r = 0; r < inH!; r += 1) {
            for (let k = 0; k < inW!; k += 1) {
              const start = (r * inW! + k) * inC!;
              const to = ((r + top) * outW! + k + left) * outC! + before;
              for (let i = 0; i < inC!; i += 1)
                target[to + i] = from[start + i]!;
            }
          }
        });
        break;
      }
      case "RESHAPE":
        steps.push(() => target.set(x()));
        break;
      case "CONCATENATION": {
        const sources = op.ins.map(reader);
        const axis = op.option(0, "int", 0);
        const at = axis < 0 ? axis + outShape.length : axis;
        const inner = op.ins.map((t) => sizeOf(shapeOf(t).slice(at)));
        const outer = sizeOf(outShape.slice(0, at));
        steps.push(() => {
          let to = 0;
          for (let i = 0; i < outer; i += 1) {
            sources.forEach((source, s) => {
              const size = inner[s]!;
              target.set(source().subarray(i * size, (i + 1) * size), to);
              to += size;
            });
          }
        });
        break;
      }
      case "RESIZE_BILINEAR":
        steps.push(
          resize(
            x,
            y,
            inShape,
            outShape,
            op.option(2, "byte", 0) === 1,
            op.option(3, "byte", 0) === 1,
          ),
        );
        break;
      case "MAX_POOL_2D":
      case "AVERAGE_POOL_2D": {
        const most = op.name === "MAX_POOL_2D";
        const same = op.option(0, "byte", 0) === 0;
        const strideW = op.option(1, "int", 1);
        const strideH = op.option(2, "int", 1);
        const wide = op.option(3, "int", 1);
        const tall = op.option(4, "int", 1);
        const [, inH, inW, channels] = inShape;
        const [, outH, outW] = outShape;
        const top = windowOf(inH!, tall, strideH, 1, same, outH!);
        const left = windowOf(inW!, wide, strideW, 1, same, outW!);
        steps.push(() => {
          const from = x();
          let to = 0;
          for (let row = 0; row < outH!; row += 1) {
            for (let col = 0; col < outW!; col += 1) {
              for (let k = 0; k < channels!; k += 1, to += 1) {
                let best = -Infinity;
                let sum = 0;
                let count = 0;
                for (let r = 0; r < tall; r += 1) {
                  const atRow = row * strideH - top + r;
                  if (atRow < 0 || atRow >= inH!) continue;
                  for (let q = 0; q < wide; q += 1) {
                    const atCol = col * strideW - left + q;
                    if (atCol < 0 || atCol >= inW!) continue;
                    const value = from[(atRow * inW! + atCol) * channels! + k]!;
                    sum += value;
                    count += 1;
                    if (value > best) best = value;
                  }
                }
                target[to] = most ? best : sum / count;
              }
            }
          }
        });
        break;
      }
      case "Convolution2DTransposeBias": {
        steps.push(
          transposed(
            x,
            y,
            known(b!) as Floats,
            known(c!) as Floats,
            inShape,
            outShape,
            shapeOf(b!),
            op.custom[1]!,
            op.custom[0] === 1,
          ),
        );
        break;
      }
      default:
        throw new Error(`The network uses ${op.name}, which isn't supported`);
    }
    op.ins.forEach((t) => {
      const buffer = owner.get(t);
      if (buffer && last.get(t) === o && !free.includes(buffer)) {
        free.push(buffer);
      }
    });
  });

  return {
    inputShape: shapeOf(ins[0]!),
    run(input) {
      given = input;
      for (const step of steps) step();
      return outs.map((t) => places.get(t)!);
    },
  };
}
