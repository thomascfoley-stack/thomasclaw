import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ hydra: false }));
vi.mock("~/server/clients/hydradb", () => ({
  isHydraConfigured: () => mocks.hydra,
}));

import { OPERATOR_CONTACT, OPERATOR_NAME } from "~/lib/operator";
import Page from "./page";

it("says where memory is kept on this site, not where it might be", () => {
  const here = renderToStaticMarkup(<Page />);
  expect(here).not.toContain("If this site");
  expect(here).not.toContain("with a copy of your chats");
  expect(here).toContain("If you connect your own HydraDB");

  mocks.hydra = true;
  const there = renderToStaticMarkup(<Page />);
  expect(there).toContain(
    "Your memories and files are kept with HydraDB, with a copy of your chats.",
  );
  expect(there).not.toContain("If you connect your own HydraDB");
});

it("says when an avatar's picture goes to an AI company", () => {
  expect(renderToStaticMarkup(<Page />)).toMatch(
    /your browser looks for the face in it\. Only if your browser isn(&#x27;|')t sure, the picture also goes to your AI model/,
  );
});

it("names who runs the site and how to reach them", () => {
  const html = renderToStaticMarkup(<Page />);
  expect(html).toContain(`Claw is run by ${OPERATOR_NAME}`);
  expect(html).toContain(`href="mailto:${OPERATOR_CONTACT}"`);
});
