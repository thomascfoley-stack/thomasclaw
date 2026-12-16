"use client";

import Link from "next/link";
import { OPERATOR_NAME } from "~/lib/operator";
import { OpenClawLogo } from "./openclaw-logo";

interface TrustClawBrandProps {
  size?: "sm" | "md" | "lg";
  logoLink?: string;
}

const SIZES = {
  sm: {
    logo: 20,
    text: "text-xs",
    by: "text-2xs",
    gap: "gap-1.5",
    tagline: "max-w-[180px]",
  },
  md: {
    logo: 24,
    text: "text-lg",
    by: "text-2xs",
    gap: "gap-2",
    tagline: "max-w-[260px]",
  },
  lg: {
    logo: 48,
    text: "text-2xl",
    by: "text-2xs",
    gap: "gap-3",
    tagline: "max-w-[360px]",
  },
} as const;

// The product lockup: the claw logo, then the name and who makes it.
export function TrustClawBrand({ size = "md", logoLink }: TrustClawBrandProps) {
  const s = SIZES[size];

  const logo = <OpenClawLogo size={s.logo} />;

  return (
    <div className={`flex min-w-0 items-center ${s.gap}`}>
      {logoLink ? (
        <Link
          href={logoLink}
          aria-label="Claw home"
          className="duration-fast ease-out-quad transition-opacity hover:opacity-80"
        >
          {logo}
        </Link>
      ) : (
        logo
      )}
      <div className="flex min-w-0 flex-col leading-tight">
        <span
          className={`${s.text} text-gradient font-heading truncate font-semibold tracking-tight`}
        >
          Claw
        </span>
        <span className={`${s.by} ${s.tagline} text-muted-foreground truncate`}>
          by {OPERATOR_NAME}
        </span>
      </div>
    </div>
  );
}
