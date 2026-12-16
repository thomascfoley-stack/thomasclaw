"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Brain, Building2, PenLine, Plug } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { showTrpcErrorToast } from "~/components/core/toast-notifications";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Spinner } from "~/components/ui/spinner";
import type { AuthorizeRequestInput } from "~/server/mcp/authorize-request.schema";

type Decision = "approve" | "deny";

export function AuthorizeConsent({
  request,
  clientName,
  redirectHost,
  email,
  knowledge,
  companyBrain,
}: {
  request: AuthorizeRequestInput;
  clientName: string;
  redirectHost: string;
  email: string;
  // What a search of it finds on this site.
  knowledge: string;
  companyBrain: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<Decision | null>(null);
  const authorize = trpc.mcp.authorize.useMutation();

  const decide = async (decision: Decision) => {
    setPending(decision);
    try {
      const { redirectTo } = await authorize.mutateAsync({
        ...request,
        decision,
      });
      // Stay pending: the browser is leaving for the app's callback.
      router.push(redirectTo);
    } catch (error) {
      showTrpcErrorToast(error);
      setPending(null);
    }
  };

  const abilities = [
    { icon: Brain, text: "Search your saved memories" },
    { icon: BookOpen, text: `Search your knowledge: ${knowledge}` },
    ...(companyBrain
      ? [{ icon: Building2, text: `Search the ${companyBrain} company brain` }]
      : []),
    { icon: PenLine, text: "Save new memories" },
  ];

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plug aria-hidden="true" className="size-5" />
          Connect {clientName} to Claw
        </CardTitle>
        <CardDescription>
          {clientName} is asking to use your Claw memory as{" "}
          <span className="text-foreground font-medium break-all">{email}</span>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="space-y-3">
          {abilities.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-3 text-sm">
              <Icon aria-hidden="true" className="text-muted-foreground mt-0.5 size-4 shrink-0" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground text-sm">
          It can&apos;t send email or messages and can&apos;t delete anything.
          Approving returns you to{" "}
          <span className="text-foreground font-medium break-all">{redirectHost}</span>.
          Only approve if you just started connecting there.
        </p>
      </CardContent>
      <CardFooter className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button
          type="button"
          className="min-h-11 w-full sm:min-h-9 sm:w-auto"
          disabled={pending !== null}
          onClick={() => void decide("approve")}
        >
          {pending === "approve" ? <Spinner /> : null}
          Approve
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:min-h-9 sm:w-auto"
          disabled={pending !== null}
          onClick={() => void decide("deny")}
        >
          {pending === "deny" ? <Spinner /> : null}
          Deny
        </Button>
      </CardFooter>
    </Card>
  );
}
