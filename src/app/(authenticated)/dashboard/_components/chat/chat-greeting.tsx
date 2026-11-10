"use client";

import dayjs from "~/lib/dayjs";
import { authClient } from "~/clients/auth/react";
import { OpenClawLogo } from "~/app/_components/openclaw-logo";

function partOfDay(hour: number): string {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function ChatGreeting() {
  const { data } = authClient.useSession();
  const firstName = data?.user.name?.trim().split(/\s+/)[0];

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 flex flex-col items-center gap-4 px-4 pb-6 text-center duration-500 md:pb-8">
      <OpenClawLogo size={52} className="opacity-95" />
      <div className="space-y-1.5">
        <h2 className="font-heading text-2xl font-bold tracking-tight text-balance md:text-4xl">
          {partOfDay(dayjs().hour())}
          {firstName ? `, ${firstName}` : ""}
        </h2>
        <p className="text-muted-foreground text-sm md:text-base">
          What should we get done?
        </p>
      </div>
    </div>
  );
}
