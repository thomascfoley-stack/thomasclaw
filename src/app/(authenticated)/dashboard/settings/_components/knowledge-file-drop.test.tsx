// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const said = vi.hoisted(() => [] as string[]);
vi.mock("~/components/core/toast-notifications", () => ({
  showErrorToast: (message: string) => said.push(message),
  showInfoToast: (message: string) => said.push(message),
  showSuccessToast: (message: string) => said.push(message),
  showTrpcErrorToast: () => said.push("the error alone"),
}));

import { KnowledgeFileDrop } from "./knowledge-file-drop";

afterEach(cleanup);
beforeEach(() => {
  said.length = 0;
});

const choose = async (
  upload: (file: File) => Promise<string | null>,
  ...names: string[]
) => {
  const onAdded = vi.fn();
  const { container } = render(
    <KnowledgeFileDrop upload={upload} onAdded={onAdded} disabled={false} />,
  );
  await userEvent.upload(
    container.querySelector("input")!,
    names.map((name) => new File(["x"], name)),
  );
  return onAdded;
};

it("says last what there is to know about a file that was added", async () => {
  const onAdded = await choose(
    (file) => Promise.resolve(file.name === "long.txt" ? "Cut short." : null),
    "long.txt",
    "short.txt",
  );
  await waitFor(() =>
    expect(said).toEqual(["2 files added", "long.txt: Cut short."]),
  );
  expect(onAdded).toHaveBeenCalledWith(2);
});

it("names the file that failed when there are several", async () => {
  const fail = (file: File) =>
    file.name === "a.txt"
      ? Promise.reject(new Error("no"))
      : Promise.resolve(null);
  await choose(fail, "a.txt", "b.txt");
  await waitFor(() =>
    expect(said).toEqual([
      "a.txt: Something went wrong. Please try again.",
      "File added",
    ]),
  );
  said.length = 0;
  cleanup();
  await choose(fail, "a.txt");
  await waitFor(() => expect(said).toEqual(["the error alone"]));
});
