import "~/styles/globals.css";

import { type Metadata, type Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Toaster } from "~/components/ui/sonner";
import { TRPCReactProvider } from "~/clients/trpc";
import { ThemeProvider } from "~/components/core/theme-provider";

const primary = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
  display: "swap",
});
const code = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const DESCRIPTION =
  "Run a team of AI agents on one shared context graph. Built on HydraDB, so nothing you or your agents learn gets lost.";

// Titles read "<page> · HydraSpace". The share card is
// src/app/opengraph-image.png (and twitter-image.png), drawn to the brand
// kit's banner layout; Next sets their absolute URLs from the deployment.
export const metadata: Metadata = {
  title: { default: "HydraSpace", template: "%s · HydraSpace" },
  description: DESCRIPTION,
  applicationName: "HydraSpace",
  openGraph: {
    type: "website",
    siteName: "HydraSpace",
    title: "HydraSpace",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "HydraSpace",
    description: DESCRIPTION,
  },
  // The brand kit's favicon: the orange emblem, no background. The per-prospect demo landings
  // (/ford, /gm, …) override this with their own brand mark via route metadata
  // in src/app/[brand]/page.tsx.
  icons: [
    { rel: "icon", url: "/icon.svg", type: "image/svg+xml" },
    { rel: "icon", url: "/favicon.ico", sizes: "any" },
    { rel: "apple-touch-icon", url: "/apple-icon.png" },
  ],
};

// Without this, mobile browsers render at ~980px desktop width and ignore
// every responsive breakpoint. This is the single highest-impact mobile fix.
// interactiveWidget makes the layout viewport shrink when the on-screen
// keyboard opens, so the chat composer stays visible above it (with h-dvh
// shells) instead of being covered.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${primary.variable} ${code.variable}`}
      suppressHydrationWarning
    >
      <body className="bg-background min-h-screen font-sans antialiased">
        <ThemeProvider>
          <TRPCReactProvider>
            {children}
            <Toaster />
            <div id="dialog-portal" />
          </TRPCReactProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
