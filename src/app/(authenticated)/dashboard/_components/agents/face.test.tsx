// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_FACES } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { Face } from "./face";

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Face", () => {
  it("draws every member of the cast with two eyes that blink and a mouth that grins", () => {
    for (const { key } of AGENT_FACES) {
      const { container, unmount } = render(<Face face={key} size={40} />);
      expect(container.querySelectorAll(".face-eye")).toHaveLength(2);
      expect(container.querySelectorAll(".face-lid")).toHaveLength(2);
      expect(container.querySelectorAll(".face-smile")).toHaveLength(1);
      expect(container.querySelectorAll(".face-grin")).toHaveLength(1);
      unmount();
    }
  });

  it("keeps its gradients and clips apart when two faces share a page", () => {
    const { container } = render(
      <>
        <Face face="pip" size={40} />
        <Face face="pip" size={40} />
      </>,
    );
    const ids = [...container.querySelectorAll("[id]")].map((node) => node.id);
    expect(ids.length).toBeGreaterThan(10);
    expect(new Set(ids).size).toBe(ids.length);
    const used = [...container.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(
      (match) => match[1],
    );
    expect(used.length).toBeGreaterThan(10);
    expect(used.every((id) => ids.includes(id ?? ""))).toBe(true);
  });

  it("rests a sleepy character's lids part of the way down", () => {
    const { container } = render(<Face face="luna" size={40} />);
    const lid = container.querySelector<SVGGElement>(".face-lid");
    const eye = lid?.closest<SVGGElement>("[style]");
    expect(eye?.style.getPropertyValue("--lid-rest")).toBe("-64%");
  });

  it("looks towards the pointer, and not at all under reduced motion", async () => {
    const reduced = { matches: false };
    vi.stubGlobal("matchMedia", () => reduced);
    const moving = render(<Face face="mochi" size={40} />);
    const face = moving.container.querySelector<SVGSVGElement>(".agent-face")!;
    face.getBoundingClientRect = () =>
      ({ left: 100, top: 100, width: 40, height: 40 }) as DOMRect;
    window.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 520, clientY: 120 }),
    );
    await nextFrame();
    expect(face.hasAttribute("data-tracking")).toBe(true);
    expect(face.style.getPropertyValue("--face-x")).toBe("1.000");
    expect(face.style.getPropertyValue("--face-y")).toBe("0.000");
    moving.unmount();

    reduced.matches = true;
    const still = render(<Face face="mochi" size={40} />);
    const calm = still.container.querySelector<SVGSVGElement>(".agent-face")!;
    window.dispatchEvent(
      new MouseEvent("pointermove", { clientX: 520, clientY: 120 }),
    );
    await nextFrame();
    expect(calm.hasAttribute("data-tracking")).toBe(false);
  });
});
