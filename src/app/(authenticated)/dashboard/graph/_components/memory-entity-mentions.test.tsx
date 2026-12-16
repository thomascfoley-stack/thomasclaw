// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { GraphNode } from "./graph-model";

vi.mock("~/clients/trpc", () => {
  const item = { updatedAt: null, mentions: true };
  const data = {
    memories: [{ ...item, id: "m", bucket: "general", content: "יום שלישי" }],
    documents: [
      { ...item, id: "d", kind: "knowledge", title: "פגישה", snippet: "בעשר" },
    ],
    more: false,
  };
  return {
    trpc: {
      trustclaw: { getMemoryEntity: { useQuery: () => ({ data }) } },
    },
  };
});

import { MemoryEntityMentions } from "./memory-entity-mentions";

// Safari leaves such a paragraph on the left in a list otherwise.
it("lines Hebrew and Arabic up on the right", () => {
  const { container } = render(
    <MemoryEntityMentions
      node={{ id: "n", label: "Ana" } as GraphNode}
      builtIn={false}
      bucketLabels={new Map()}
      scope={{ kind: "me" }}
    />,
  );
  const texts = [...container.querySelectorAll('li [dir="auto"]')];
  expect(texts).toHaveLength(3);
  for (const text of texts) expect(text).toHaveClass("text-start");
});
