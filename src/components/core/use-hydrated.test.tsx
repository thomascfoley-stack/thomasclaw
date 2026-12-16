// @vitest-environment jsdom
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useHydrated } from "./use-hydrated";

function Page() {
  return <p>{useHydrated() ? "Full page" : "Outline"}</p>;
}

describe("useHydrated", () => {
  let root: Root | undefined;
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    cleanup();
    document.body.innerHTML = "";
  });

  it("matches the server's outline first, then shows the page", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Page />);
    document.body.append(container);
    expect(container.textContent).toBe("Outline");

    const onRecoverableError = vi.fn();
    act(() => {
      root = hydrateRoot(container, <Page />, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.textContent).toBe("Full page");
  });

  it("shows the page at once when opened from inside the app", () => {
    const seen: string[] = [];
    function Watched() {
      const text = useHydrated() ? "Full page" : "Outline";
      seen.push(text);
      return <p>{text}</p>;
    }
    render(<Watched />);
    expect(screen.getByText("Full page")).toBeTruthy();
    expect(seen).not.toContain("Outline");
  });
});
