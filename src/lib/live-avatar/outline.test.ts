import { describe, expect, it } from "vitest";
import { plugged, type Outline } from "./outline";

describe("plugged", () => {
  const square = (x: number, y: number, side: number) => [
    ...[x, y],
    ...[x + side, y],
    ...[x + side, y + side],
    ...[x, y + side],
  ];
  const hole = (x: number, y: number, side: number) => [
    ...[x, y],
    ...[x, y + side],
    ...[x + side, y + side],
    ...[x + side, y],
  ];

  it("closes small holes and keeps large ones and loose pieces", () => {
    const arm: Outline = [
      square(0.1, 0.1, 0.5),
      hole(0.15, 0.15, 0.05),
      hole(0.3, 0.3, 0.25),
      square(0.8, 0.8, 0.04),
    ];
    expect(plugged(arm)).toEqual([arm[0], arm[2], arm[3]]);
  });
});
