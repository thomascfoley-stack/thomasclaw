// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterOutputs } from "~/clients/trpc";

type Status = RouterOutputs["trustclaw"]["getHydraKeyStatus"];
type Left = { leftCollection: string | null };
type Mutation = { onSuccess: (result: Left) => void };

const { mocks } = vi.hoisted(() => ({
  mocks: {
    status: undefined as Status | undefined,
    member: false,
    left: { leftCollection: null } as Left,
    set: vi.fn(),
    clear: vi.fn(),
    startCopy: vi.fn(),
  },
}));
vi.mock("~/components/core/toast-notifications", () => ({
  showSuccessToast: vi.fn(),
  trpcToastOnError: vi.fn(),
}));
vi.mock("~/clients/trpc", () => {
  const mutation = (name: "set" | "clear") => (options: Mutation) => ({
    isPending: false,
    mutateAsync: async (input: object) => {
      mocks[name](input);
      options.onSuccess(mocks.left);
    },
  });
  return {
    trpc: {
      useUtils: () => ({
        trustclaw: { getHydraKeyStatus: { invalidate: vi.fn() } },
      }),
      trustclaw: {
        getHydraKeyStatus: {
          useQuery: () => ({
            data: mocks.status,
            isLoading: false,
            error: null,
          }),
        },
        setHydraApiKey: { useMutation: mutation("set") },
        clearHydraApiKey: { useMutation: mutation("clear") },
        startHydraCopy: {
          useMutation: () => ({ isPending: false, mutate: mocks.startCopy }),
        },
      },
      office: {
        spaces: {
          company: { useQuery: () => ({ data: { member: mocks.member } }) },
        },
      },
    },
  };
});

import { HydraApiKeySettings } from "./hydra-api-key-settings";

const copy = {
  total: 340,
  copied: 340,
  refused: 0,
  toRemove: 0,
  problem: null,
};
const connected = (
  more: Partial<NonNullable<Status["copy"]>> = {},
): Status => ({
  hasKey: true,
  database: "notes",
  keyHint: "…cdef",
  copiesMemory: true,
  copyOn: true,
  copy: { ...copy, ...more },
});
const show = (status: Status) => {
  mocks.status = status;
  return render(<HydraApiKeySettings />).container;
};
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  mocks.member = false;
  mocks.left = { leftCollection: null };
  mocks.set.mockReset();
  mocks.clear.mockReset();
  mocks.startCopy.mockReset();
});
afterEach(cleanup);

describe("HydraApiKeySettings", () => {
  it("says how far the copy is", () => {
    expect(show(connected())).toHaveTextContent("Up to date: 340 copied.");
    cleanup();
    expect(show(connected({ copied: 120 }))).toHaveTextContent(
      "Copied 120 of 340.",
    );
    cleanup();
    expect(show(connected({ total: 0, copied: 0 }))).toHaveTextContent(
      "Nothing to copy yet.",
    );
    cleanup();
    const stopped = show(
      connected({ copied: 120, problem: "HydraDB isn't answering." }),
    );
    expect(stopped).toHaveTextContent("Copied 120 of 340.");
    expect(stopped).toHaveTextContent("HydraDB isn't answering.");
    cleanup();
    expect(show(connected({ copied: 338, refused: 2 }))).toHaveTextContent(
      "HydraDB didn't take 2 of them. They are still found here.",
    );
    cleanup();
    expect(show({ ...connected(), copy: null })).toHaveTextContent(
      "This key can't be read any more. Replace it to go on.",
    );
  });

  it("disconnects, and deletes the copy there only when asked", async () => {
    show(connected());
    click("Disconnect");
    click("Disconnect");
    await vi.waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledWith({ deleteCopy: false }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByRole("alertdialog")).toBeNull(),
    );

    mocks.left = { leftCollection: "claw_memory_1" };
    click("Disconnect");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /delete the copy in my HydraDB/ }),
    );
    click("Disconnect");
    await vi.waitFor(() =>
      expect(mocks.clear).toHaveBeenLastCalledWith({ deleteCopy: true }),
    );
    expect(
      await screen.findByText(/delete the collection claw_memory_1/),
    ).toHaveTextContent('The copy in "notes" couldn\'t be deleted.');
  });

  it("copies to a key from before only when asked", () => {
    const card = show({ ...connected(), copyOn: false, copy: null });
    expect(card).toHaveTextContent(
      "Your memory isn't copied there. You saved this key before that was possible.",
    );
    expect(card).not.toHaveTextContent("can't be read");
    click("Disconnect");
    expect(screen.queryByRole("checkbox")).toBeNull();
    click("Cancel");
    expect(mocks.startCopy).not.toHaveBeenCalled();
    click("Copy my memory there too");
    expect(mocks.startCopy).toHaveBeenCalledOnce();
  });

  it("asks about the old copy when the database is another one", async () => {
    show(connected());
    click("Replace");
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    type("API key", "hk_new");
    expect(screen.queryByRole("checkbox")).toBeNull();
    type("Database", "other");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /delete the copy in "notes"/ }),
    );
    click("Save");
    await vi.waitFor(() =>
      expect(mocks.set).toHaveBeenCalledWith({
        apiKey: "hk_new",
        database: "other",
        copyMemory: true,
        deleteOldCopy: true,
      }),
    );
  });

  it("mentions Ultra Agent only to the team building it", () => {
    expect(show(connected())).not.toHaveTextContent("Ultra Agent");
    cleanup();
    mocks.member = true;
    expect(show(connected())).toHaveTextContent("Ultra Agent");
  });

  it("is about Ultra Agent alone where the site has its own HydraDB", async () => {
    const card = show({
      ...connected(),
      copiesMemory: false,
      copyOn: false,
      copy: null,
    });
    expect(card).toHaveTextContent("HydraDB API key");
    expect(card).not.toHaveTextContent("copied");
    expect(card).not.toHaveTextContent("can't be read");
    click("Remove");
    expect(screen.queryByRole("checkbox")).toBeNull();
    click("Remove key");
    await vi.waitFor(() =>
      expect(mocks.clear).toHaveBeenCalledWith({ deleteCopy: false }),
    );
  });
});
