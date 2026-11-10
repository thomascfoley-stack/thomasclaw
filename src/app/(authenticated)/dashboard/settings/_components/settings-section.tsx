import type { ReactNode } from "react";
import { ErrorBoundary } from "~/components/core/error-boundary";

export function SettingsSection({
  id,
  children,
}: {
  id: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6">
      <ErrorBoundary>{children}</ErrorBoundary>
    </section>
  );
}
