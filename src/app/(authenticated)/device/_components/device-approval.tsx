"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CheckCircle2, Smartphone, XCircle } from "lucide-react";
import { authClient } from "~/clients/auth/react";
import { showErrorToast } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Input } from "~/components/ui/input";
import { Spinner } from "~/components/ui/spinner";
import {
  deviceCodeFormInput,
  type DeviceCodeFormInput,
  type DeviceCodeFormOutput,
} from "./device-approval.schema";

type Outcome = "approved" | "denied" | null;

export function DeviceApproval({ initialCode }: { initialCode: string }) {
  const [outcome, setOutcome] = useState<Outcome>(null);
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const form = useForm<DeviceCodeFormInput, unknown, DeviceCodeFormOutput>({
    resolver: zodResolver(deviceCodeFormInput),
    defaultValues: { code: initialCode },
  });

  const decide = async (
    values: DeviceCodeFormOutput,
    decision: "approve" | "deny",
  ) => {
    setPending(decision);
    try {
      const result =
        decision === "approve"
          ? await authClient.device.approve({ userCode: values.code })
          : await authClient.device.deny({ userCode: values.code });
      if (result.error) {
        showErrorToast(
          result.error.error === "device_code_already_processed"
            ? "That code was already used. Start again in the app."
            : "That code is wrong or expired. Start again in the app.",
        );
        return;
      }
      setOutcome(decision === "approve" ? "approved" : "denied");
    } finally {
      setPending(null);
    }
  };

  if (outcome) {
    return (
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {outcome === "approved" ? (
              <CheckCircle2
                aria-hidden="true"
                className="text-primary size-5"
              />
            ) : (
              <XCircle aria-hidden="true" className="text-destructive size-5" />
            )}
            {outcome === "approved" ? "Phone signed in" : "Sign-in refused"}
          </CardTitle>
          <CardDescription>
            {outcome === "approved"
              ? "Go back to the ThomasClaw app; it finishes on its own in a few seconds."
              : "The app was not signed in. You can close this page."}
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Smartphone aria-hidden="true" className="size-5" />
          Sign in the ThomasClaw app
        </CardTitle>
        <CardDescription>
          Approve only if you just started sign-in on your own phone and the
          code below matches the one it shows. Approving gives that app full
          access to your account.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Form {...form}>
          <form
            onSubmit={(event) =>
              void form.handleSubmit((values) => decide(values, "approve"))(
                event,
              )
            }
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="code"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Code shown in the app</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      className="min-h-11 font-mono text-lg tracking-widest"
                      {...field}
                    />
                  </FormControl>
                  <FormDescription>
                    Codes expire after 10 minutes.
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button
                type="submit"
                className="min-h-11 sm:min-h-9"
                disabled={pending !== null}
              >
                {pending === "approve" ? <Spinner /> : null}
                Approve
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={pending !== null}
                onClick={() =>
                  void form.handleSubmit((values) => decide(values, "deny"))()
                }
              >
                {pending === "deny" ? <Spinner /> : null}
                Deny
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}
