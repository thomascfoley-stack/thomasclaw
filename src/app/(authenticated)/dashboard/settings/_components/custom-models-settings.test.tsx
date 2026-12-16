// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ add: vi.fn(), toast: vi.fn() }));
vi.mock("~/clients/trpc", () => {
  const query = (data: object | undefined) => ({
    useQuery: () => ({ data, isLoading: false, error: null }),
  });
  const invalidate = { invalidate: vi.fn() };
  return {
    trpc: {
      useUtils: () => ({
        trustclaw: {
          getCustomModels: invalidate,
          getInstance: invalidate,
          getClaudeModels: invalidate,
        },
      }),
      trustclaw: {
        getCustomModels: query({ models: [] }),
        getInstance: query(undefined),
        getAnthropicKeyStatus: query(undefined),
        deleteCustomModel: { useMutation: () => ({ isPending: false }) },
        addCustomModel: {
          useMutation: (options: {
            onSuccess: () => void;
            onError: (error: object) => void;
          }) => ({
            isPending: false,
            mutateAsync: async (values: object) => {
              const error = mocks.add(values) as object | undefined;
              if (!error) return options.onSuccess();
              options.onError(error);
              throw new Error("refused");
            },
          }),
        },
      },
    },
  };
});
vi.mock("~/components/core/toast-notifications", () => ({
  showSuccessToast: vi.fn(),
  trpcToastOnError: mocks.toast,
}));

import { CustomModelsSettings } from "./custom-models-settings";

const UNLISTED = {
  data: { code: "UNPROCESSABLE_CONTENT" },
  message:
    'OpenAI has no model called "gpt-5.5x". Did you mean openai/gpt-5.5?',
};
const anywayButton = () =>
  screen.queryByRole("button", { name: "Add it anyway" });

async function submit(modelId: string) {
  await userEvent.type(screen.getByLabelText("Model id"), modelId);
  await userEvent.click(screen.getByRole("button", { name: /Add model/ }));
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it("shows a name the provider doesn't have under the field, and can add it anyway", async () => {
  mocks.add.mockReturnValueOnce(UNLISTED);
  render(<CustomModelsSettings />);
  await submit("openai/gpt-5.5x");
  expect(await screen.findByText(UNLISTED.message)).toBeInTheDocument();
  expect(mocks.toast).not.toHaveBeenCalled();

  await userEvent.click(anywayButton()!);
  await waitFor(() =>
    expect(mocks.add).toHaveBeenLastCalledWith(
      expect.objectContaining({ modelId: "openai/gpt-5.5x", anyway: true }),
    ),
  );
  expect(anywayButton()).toBeNull();
});

it("checks again once the name is corrected", async () => {
  mocks.add.mockReturnValueOnce(UNLISTED);
  render(<CustomModelsSettings />);
  await submit("openai/gpt-5.5x");
  await waitFor(() => expect(anywayButton()).not.toBeNull());

  await userEvent.type(screen.getByLabelText("Model id"), "{Backspace}");
  await waitFor(() => expect(anywayButton()).toBeNull());
  await userEvent.click(screen.getByRole("button", { name: /Add model/ }));
  await waitFor(() => expect(mocks.add).toHaveBeenCalledTimes(2));
  expect(mocks.add.mock.calls[1]?.[0]).toEqual({ modelId: "openai/gpt-5.5" });
});

it("leaves other failures to the toast", async () => {
  mocks.add.mockReturnValueOnce({
    data: { code: "BAD_REQUEST" },
    message: "OpenAI rejected this API key. Double-check and try again.",
  });
  render(<CustomModelsSettings />);
  await submit("openai/gpt-5.5");
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
  expect(anywayButton()).toBeNull();
});
