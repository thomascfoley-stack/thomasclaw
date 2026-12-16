import Link from "next/link";
import { LandingNav } from "./_components/landing-nav";
import { HeroSection } from "./_components/hero-section";
import { FeaturesSection } from "./_components/features-section";
import { SecuritySection } from "./_components/security-section";
import { ComparisonSection } from "./_components/comparison-section";
import { BottomCtaSection } from "./_components/bottom-cta-section";
import { TrustClawBrand } from "./_components/trustclaw-brand";
import { isTelegramConfigured } from "~/server/clients/telegram";

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Claw",
  description: `Personal AI agent with 500+ tool integrations${
    isTelegramConfigured()
      ? ", scheduled tasks, and a Telegram bot"
      : " and scheduled tasks"
  }. Runs on your own AI key.`,
  applicationCategory: "Productivity",
  operatingSystem: "Web",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
};

export default function Page() {
  return (
    <>
      <script type="application/ld+json">{JSON.stringify(jsonLd)}</script>
      <div className="bg-background relative flex min-h-screen flex-col overflow-x-hidden">
        <div
          className="ambient-glow pointer-events-none absolute inset-0 h-[820px]"
          aria-hidden
        />
        <a
          href="#main-content"
          className="focus:bg-primary focus:text-primary-foreground sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[60] focus:rounded-md focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
        >
          Skip to content
        </a>
        <LandingNav />

        <main id="main-content" className="relative flex-1">
          <HeroSection />
          <FeaturesSection />
          <SecuritySection />
          <ComparisonSection />
          <BottomCtaSection />
        </main>

        <footer className="border-border relative border-t px-4 py-6">
          <div className="text-muted-foreground mx-auto flex max-w-6xl flex-col items-center gap-2 text-center text-xs">
            <TrustClawBrand size="sm" />
            <p>Your keys, your data, your agent.</p>
            <Link
              href="/privacy"
              className="hover:text-foreground underline underline-offset-4"
            >
              Privacy
            </Link>
          </div>
        </footer>
      </div>
    </>
  );
}
