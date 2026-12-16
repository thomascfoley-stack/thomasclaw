// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const TOTAL = 320;
vi.mock("~/clients/trpc", () => ({
  trpc: {
    trustclaw: {
      getBuckets: { useQuery: () => ({ data: { buckets: [] } }) },
      getKnowledgeSources: {
        useQuery: ({ limit } = { limit: 200 }) => ({
          data: {
            keepsOriginals: false,
            total: TOTAL,
            sources: Array.from({ length: Math.min(limit, TOTAL) }, (_, n) => ({
              id: `${n}`,
              title: `File ${n}`,
            })),
          },
        }),
      },
    },
  },
}));
vi.mock("./knowledge-upload-zone", () => ({ KnowledgeUploadZone: () => null }));
vi.mock("./knowledge-url-form", () => ({ KnowledgeUrlForm: () => null }));
vi.mock("./knowledge-source-row", () => ({
  KnowledgeSourceRow: ({ source }: { source: { title: string } }) => (
    <li>{source.title}</li>
  ),
}));

import { KnowledgeSourcesSettings } from "./knowledge-sources-settings";

afterEach(cleanup);

it("reaches the oldest of a long list, to delete it", () => {
  render(<KnowledgeSourcesSettings />);
  expect(screen.getAllByRole("listitem")).toHaveLength(200);
  expect(screen.queryByText("File 319")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(screen.getByText("File 319")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
});
