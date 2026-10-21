"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLink, MessageCircle } from "lucide-react";
import { authClient } from "~/clients/auth/react";
import { trpc, type RouterOutputs } from "~/clients/trpc";
import {
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import dayjs from "~/lib/dayjs";
import { loginPathWithNext } from "~/lib/login-redirect";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "~/components/ui/form";
import { Spinner } from "~/components/ui/spinner";
import {
  createLinkCodeInput,
  type CreateLinkCodeInput,
} from "~/server/assistant/channels/whatsapp-link.schema";
import { WhatsAppLinkCardSkeleton } from "./whatsapp-link-card.skeleton";

type LinkCode = RouterOutputs["assistant"]["whatsapp"]["createLinkCode"];

export function WhatsAppLinkCard() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [linkCode, setLinkCode] = useState<LinkCode | null>(null);
  const state = trpc.assistant.whatsapp.linkState.useQuery(undefined, {
    // While a code is out, watch for the message that makes it pending.
    refetchInterval: linkCode ? 5000 : false,
  });
  const invalidate = () => void utils.assistant.whatsapp.linkState.invalidate();
  const createCode = trpc.assistant.whatsapp.createLinkCode.useMutation();
  const confirm = trpc.assistant.whatsapp.confirmLink.useMutation({
    onSuccess: invalidate,
  });
  const reject = trpc.assistant.whatsapp.rejectLink.useMutation({
    onSuccess: invalidate,
  });
  const unlink = trpc.assistant.whatsapp.unlink.useMutation({
    onSuccess: invalidate,
  });
  const form = useForm<CreateLinkCodeInput>({
    resolver: zodResolver(createLinkCodeInput),
    defaultValues: { optIn: false },
  });

  const onCreate = async (values: CreateLinkCodeInput) => {
    try {
      setLinkCode(await createCode.mutateAsync(values));
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const onConfirm = async (identityId: string) => {
    try {
      await confirm.mutateAsync({ identityId });
      setLinkCode(null);
      showSuccessToast("WhatsApp now talks to your Assistant thread.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const onReject = async (identityId: string) => {
    try {
      await reject.mutateAsync({ identityId });
      setLinkCode(null);
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  const onUnlink = async () => {
    try {
      await unlink.mutateAsync();
      showSuccessToast("WhatsApp unlinked.");
    } catch (error) {
      showTrpcErrorToast(error);
    }
  };

  // Step-up: confirming needs a session created in the last 10 minutes.
  const signInAgain = async () => {
    await authClient.signOut();
    router.push(loginPathWithNext("/dashboard/assistant"));
  };
  const needsFreshSignIn = confirm.error?.data?.code === "PRECONDITION_FAILED";

  if (state.isLoading) return <WhatsAppLinkCardSkeleton />;
  if (state.error) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>WhatsApp</CardTitle>
          <CardDescription>
            Couldn’t load your WhatsApp link. Refresh to try again.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const data = state.data;
  if (!data || data.status === "unavailable") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>WhatsApp</CardTitle>
          <CardDescription>
            WhatsApp isn’t set up on this deployment.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageCircle aria-hidden="true" className="size-5" />
          WhatsApp
        </CardTitle>
        <CardDescription>
          Message your Assistant thread from WhatsApp. It answers with the same
          draft-only rules as the web: it reads, drafts and remembers, and never
          sends, posts or schedules for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {data.status === "linked" ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">
              Linked to <span className="font-medium">{data.displayHint}</span>{" "}
              since {dayjs(data.linkedAt).format("MMM D, YYYY")}. Reply UNLINK
              in WhatsApp to stop.
            </p>
            <Button
              variant="outline"
              className="min-h-11 sm:min-h-9"
              disabled={unlink.isPending}
              onClick={() => void onUnlink()}
            >
              {unlink.isPending ? <Spinner /> : null}
              Unlink
            </Button>
          </div>
        ) : null}

        {data.status === "pending" ? (
          <div className="space-y-3 rounded-md border p-4">
            <p className="text-sm font-medium">
              Link WhatsApp {data.displayHint}?
            </p>
            <p className="text-muted-foreground text-sm">
              A link code just arrived from this number. Confirm only if it’s
              yours.
              {data.replacing ? ` It replaces ${data.replacing}.` : ""}
            </p>
            {needsFreshSignIn ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <p className="text-sm">
                  For your security, sign in again, then confirm within 10
                  minutes.
                </p>
                <Button
                  className="min-h-11 sm:min-h-9"
                  onClick={() => void signInAgain()}
                >
                  Sign in again
                </Button>
              </div>
            ) : null}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                className="min-h-11 sm:min-h-9"
                disabled={confirm.isPending || reject.isPending}
                onClick={() => void onConfirm(data.identityId)}
              >
                {confirm.isPending ? <Spinner /> : null}
                Confirm
              </Button>
              <Button
                variant="outline"
                className="min-h-11 sm:min-h-9"
                disabled={confirm.isPending || reject.isPending}
                onClick={() => void onReject(data.identityId)}
              >
                {reject.isPending ? <Spinner /> : null}
                Not me
              </Button>
            </div>
          </div>
        ) : null}

        {data.status === "unlinked" && linkCode ? (
          <div className="space-y-3 rounded-md border p-4">
            <p className="text-sm">
              Send this from your WhatsApp. It expires{" "}
              {dayjs(linkCode.expiresAt).fromNow()}.
            </p>
            <p className="font-mono text-2xl tracking-widest">
              LINK {linkCode.code}
            </p>
            {linkCode.chatLink ? (
              <Button asChild className="min-h-11 sm:min-h-9">
                <a href={linkCode.chatLink} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden="true" className="size-4" />
                  Open WhatsApp
                </a>
              </Button>
            ) : null}
            <p className="text-muted-foreground text-xs">
              Only numbers on this deployment’s allow-list get an answer.
            </p>
          </div>
        ) : null}

        {data.status === "unlinked" && !linkCode ? (
          <Form {...form}>
            <form
              onSubmit={(event) => void form.handleSubmit(onCreate)(event)}
              className="space-y-4"
            >
              <FormField
                control={form.control}
                name="optIn"
                render={({ field }) => (
                  <FormItem>
                    <div className="flex items-start gap-3">
                      <FormControl>
                        <Checkbox
                          className="mt-0.5"
                          checked={field.value}
                          onCheckedChange={(checked) =>
                            field.onChange(checked === true)
                          }
                        />
                      </FormControl>
                      <FormLabel className="text-sm leading-snug font-normal">
                        I agree to receive messages from my ThomasClaw Assistant
                        on WhatsApp. Messages pass through Meta’s WhatsApp Cloud
                        API.
                      </FormLabel>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button
                type="submit"
                className="min-h-11 w-full sm:min-h-9 sm:w-auto"
                disabled={createCode.isPending}
              >
                {createCode.isPending ? <Spinner /> : null}
                Get link code
              </Button>
            </form>
          </Form>
        ) : null}
      </CardContent>
    </Card>
  );
}
