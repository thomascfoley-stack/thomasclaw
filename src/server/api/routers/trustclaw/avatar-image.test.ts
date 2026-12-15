import { describe, expect, it } from "vitest";
import { decodeAvatarImage, MAX_AVATAR_BYTES } from "./avatar-image";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const url = (type: string, bytes: number[]) =>
  `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
const padded = (head: number[], length = 64) => [
  ...head,
  ...Array.from({ length: length - head.length }, () => 0),
];

describe("avatar image", () => {
  it("reads a PNG, a JPEG and a WebP", () => {
    expect(decodeAvatarImage(url("image/png", padded(PNG)))?.mimeType).toBe(
      "image/png",
    );
    expect(
      decodeAvatarImage(url("image/jpeg", padded([0xff, 0xd8, 0xff, 0xe0])))
        ?.data.length,
    ).toBe(64);
    const webp = padded([
      0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
    ]);
    expect(decodeAvatarImage(url("image/webp", webp))?.mimeType).toBe(
      "image/webp",
    );
  });

  it("refuses anything that is not the picture it claims to be", () => {
    expect(decodeAvatarImage("https://example.com/a.png")).toBeNull();
    expect(decodeAvatarImage(url("image/svg+xml", padded(PNG)))).toBeNull();
    expect(decodeAvatarImage(url("text/html", padded(PNG)))).toBeNull();
    expect(decodeAvatarImage(url("image/jpeg", padded(PNG)))).toBeNull();
    expect(
      decodeAvatarImage(url("image/png", padded([0x3c, 0x73, 0x76, 0x67]))),
    ).toBeNull();
    expect(decodeAvatarImage("data:image/png;base64,<script>")).toBeNull();
    expect(decodeAvatarImage(url("image/png", PNG))).toBeNull();
  });

  it("refuses a picture over the limit", () => {
    expect(
      decodeAvatarImage(url("image/png", padded(PNG, MAX_AVATAR_BYTES + 1))),
    ).toBeNull();
    expect(
      decodeAvatarImage(url("image/png", padded(PNG, MAX_AVATAR_BYTES))),
    ).not.toBeNull();
  });
});
