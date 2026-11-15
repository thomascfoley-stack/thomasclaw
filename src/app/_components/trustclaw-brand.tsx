"use client";

import Link from "next/link";
import { HydraLogo } from "./hydra-logo";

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

// The product lockup, set like the brand kit's: the orange emblem, then the
// name in Geist Medium at -3% tracking.
export function TrustClawBrand({ size = "md", logoLink }: TrustClawBrandProps) {
  const s = SIZES[size];

  const logo = <HydraLogo size={s.logo} />;

  return (
    <div className={`flex min-w-0 items-center ${s.gap}`}>
      {logoLink ? (
        <Link
          href={logoLink}
          className="duration-fast ease-out-quad transition-opacity hover:opacity-80"
        >
          {logo}
        </Link>
      ) : (
        logo
      )}
      <div className="flex min-w-0 flex-col leading-tight">
        <span
          className={`${s.text} text-foreground font-heading truncate font-medium tracking-[-0.03em]`}
        >
          HydraSpace
        </span>
        <span className={`${s.by} ${s.tagline} text-muted-foreground truncate`}>
          by HydraDB
        </span>
      </div>
    </div>
  );
}
