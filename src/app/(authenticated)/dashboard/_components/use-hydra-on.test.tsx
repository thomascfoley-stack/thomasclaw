// @vitest-environment jsdom
import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { expect, it, vi } from "vitest";

const status = vi.hoisted(() => ({
  data: undefined as { hydraConfigured: boolean } | undefined,
}));
vi.mock("~/clients/trpc", () => ({
  trpc: { trustclaw: { getStatus: { useQuery: () => status } } },
}));

import { useHydraOn } from "./use-hydra-on";

function Page() {
  return useHydraOn() ? <p>Lab</p> : null;
}

it("agrees with the server's HTML when the status is already here", () => {
  const container = document.createElement("div");
  container.innerHTML = renderToString(<Page />);
  status.data = { hydraConfigured: true };

  const onRecoverableError = vi.fn();
  let root: Root | undefined;
  act(() => {
    root = hydrateRoot(container, <Page />, { onRecoverableError });
  });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(container.textContent).toBe("Lab");
  act(() => root?.unmount());
});
