// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Result = { leftCollection: string | null };

const mocks = vi.hoisted(() => ({
  copyOn: false,
  left: null as string | null,
  remove: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("~/components/core/toast-notifications", () => ({
  showSuccessToast: vi.fn(),
  trpcToastOnError: vi.fn(),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    useUtils: () => ({ invalidate: () => Promise.resolve() }),
    trustclaw: {
      getHydraKeyStatus: {
        useQuery: () => ({ data: { copyOn: mocks.copyOn } }),
      },
      deleteInstance: {
        useMutation: (options: { onSuccess: (result: Result) => void }) => ({
          isPending: false,
          mutateAsync: (input: object) => {
            mocks.remove(input);
            options.onSuccess({ leftCollection: mocks.left });
            return Promise.resolve();
          },
        }),
      },
    },
  },
}));

import { DangerZone } from "./danger-zone";

const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const open = () => {
  render(<DangerZone />);
  click("Delete agent");
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "delete my agent" },
  });
};

beforeEach(() => {
  Object.assign(mocks, { copyOn: false, left: null });
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("deleting the agent", () => {
  it("says nothing about a copy to somebody who has none", async () => {
    open();
    expect(screen.queryByRole("checkbox")).toBeNull();
    click("Delete agent");
    expect(mocks.remove).toHaveBeenCalledWith({ deleteCopy: false });
    await vi.waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/dashboard"),
    );
  });

  it("takes the copy along when asked, and names one that is left", async () => {
    Object.assign(mocks, { copyOn: true, left: "claw_memory_1" });
    open();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /delete the copy in my HydraDB/ }),
    );
    click("Delete agent");
    expect(mocks.remove).toHaveBeenCalledWith({ deleteCopy: true });
    expect(
      await screen.findByText(/delete the collection claw_memory_1 there/),
    ).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
    click("OK");
    await vi.waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/dashboard"),
    );
  });
});
