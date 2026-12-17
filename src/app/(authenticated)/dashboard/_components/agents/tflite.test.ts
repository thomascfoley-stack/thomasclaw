import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FILES } from "./known-face-nets";
import { loadNet } from "./tflite";

const netAt = (name: keyof typeof FILES) => {
  const file = readFileSync(`public${FILES[name]}`);
  return loadNet(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.length),
  );
};

describe("loadNet", () => {
  it.each([
    ["close", [1, 128, 128, 3], [896 * 16, 896]],
    ["faces", [1, 192, 192, 3], [2304 * 16, 2304]],
    ["points", [1, 256, 256, 3], [478 * 3, 1]],
    ["person", [1, 256, 256, 3], [256 * 256]],
  ] as const)("runs %s", (name, shape, sizes) => {
    const net = netAt(name);
    expect(net.inputShape).toEqual(shape);
    const outputs = net.run(
      new Float32Array(shape.reduce<number>((a, b) => a * b, 1)).fill(0.5),
    );
    expect(outputs.slice(0, sizes.length).map(({ length }) => length)).toEqual(
      sizes,
    );
    expect(outputs.every((output) => output.every(Number.isFinite))).toBe(true);
  });

  it("sees no face in plain grey", () => {
    const [, scores] = netAt("close").run(
      new Float32Array(128 * 128 * 3).fill(0.5),
    );
    expect(Math.max(...scores!)).toBeLessThan(0);
  });
});

// Browsers keep these files for a year (next.config.js).
it("names every network after what is in it", () => {
  const files = readdirSync("public/face").filter((f) => f !== "LICENSE.txt");
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const hash = createHash("sha256")
      .update(readFileSync(`public/face/${file}`))
      .digest("hex");
    expect(file).toMatch(new RegExp(`^[a-z]+-${hash.slice(0, 8)}\\.\\w+$`));
  }
});
