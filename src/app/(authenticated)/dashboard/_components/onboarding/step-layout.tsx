"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { containerVariants, itemVariants } from "./onboarding.variants";

export { itemVariants } from "./onboarding.variants";

interface StepLayoutProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onNext?: () => void;
  onBack?: () => void;
  onSkip?: () => void;
  nextDisabled?: boolean;
  nextLabel?: string;
  skipLabel?: string;
  // Something is being saved: no button can be pressed until it is.
  busy?: boolean;
}

export function StepLayout({
  title,
  subtitle,
  children,
  onNext,
  onBack,
  onSkip,
  nextDisabled = false,
  nextLabel,
  skipLabel,
  busy = false,
}: StepLayoutProps) {
  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="visible"
      exit="hidden"
      className="space-y-6"
    >
      <motion.div variants={itemVariants} className="text-center">
        <h2 className="text-2xl font-bold tracking-tight md:text-3xl">
          {title}
        </h2>
        {subtitle && (
          <p className="text-muted-foreground mt-1 text-sm">{subtitle}</p>
        )}
      </motion.div>

      {children}

      <motion.div
        variants={itemVariants}
        className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center"
      >
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            disabled={busy}
            className="text-muted-foreground hover:text-foreground min-h-[44px] text-sm underline-offset-4 hover:underline"
          >
            Back
          </button>
        )}
        <div className="flex gap-2 sm:ml-auto">
          {onSkip && (
            <Button
              variant="outline"
              onClick={onSkip}
              disabled={busy}
              className="flex-1 sm:flex-none"
            >
              {skipLabel ?? "Skip"}
            </Button>
          )}
          {onNext && (
            <Button
              onClick={onNext}
              disabled={nextDisabled || busy}
              variant="brand"
              className="flex-1 shadow-md sm:flex-none"
            >
              {busy && <Spinner className="mr-2" />}
              {nextLabel ?? "Continue"}
            </Button>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
