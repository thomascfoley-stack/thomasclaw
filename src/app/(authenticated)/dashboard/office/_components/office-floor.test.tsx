// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OfficeFloor } from "./office-floor";

type SpaceError = { message: string; data: { code: string } };
type SpaceOptions = {
  retry: (failures: number, error: SpaceError) => boolean;
  refetchInterval: (query: {
    state: { error: SpaceError | null };
  }) => number | false;
};

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refetch: vi.fn(),
  getSpace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("~/clients/trpc", () => ({
  trpc: {
    office: {
      getOffice: { useQuery: () => ({ isLoading: false, error: null }) },
      spaces: { getOffice: { useQuery: mocks.getSpace } },
    },
  },
}));
vi.mock("./office-scene", () => ({ OfficeScene: () => null }));
vi.mock("./space-scene", () => ({ SpaceScene: () => null }));

const spaceError = (code: string): SpaceError => ({
  message: "That space doesn't exist or you aren't in it.",
  data: { code },
});

function renderWith(error: SpaceError): SpaceOptions {
  let options: SpaceOptions | undefined;
  mocks.getSpace.mockImplementation((_input: unknown, given: SpaceOptions) => {
    options = given;
    return { isLoading: false, error, refetch: mocks.refetch };
  });
  render(<OfficeFloor spaceId="nope" />);
  if (!options) throw new Error("The space was not asked for");
  return options;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("a space that can't be opened", () => {
  it("says so at once and leads back when it isn't the viewer's", () => {
    const gone = spaceError("NOT_FOUND");
    const options = renderWith(gone);
    expect(options.retry(0, gone)).toBe(false);
    expect(options.refetchInterval({ state: { error: gone } })).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Back to My office" }));
    expect(mocks.push).toHaveBeenCalledWith("/dashboard/office");
  });

  it("keeps trying when the server had a problem", () => {
    const broken = spaceError("INTERNAL_SERVER_ERROR");
    const options = renderWith(broken);
    expect(options.retry(0, broken)).toBe(true);
    expect(options.retry(3, broken)).toBe(false);
    expect(options.refetchInterval({ state: { error: broken } })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalled();
  });
});
