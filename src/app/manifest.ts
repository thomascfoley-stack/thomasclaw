import type { MetadataRoute } from "next";
import { isHydraConfigured } from "~/server/clients/hydradb";

// The shortcuts depend on how the running site is set up, not the build.
export const dynamic = "force-dynamic";

// The web app manifest. Safari on macOS reads it when someone chooses
// File > Add to Dock: the name, the icon (the PNGs, not apple-touch-icon),
// where the app opens, and which links stay inside it. Everything on this
// origin is in scope, so sign-in, its redirects and every page stay in the
// app; other sites open in the default browser.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "Claw",
    short_name: "Claw",
    description:
      "Your always-on AI agent that reads and sends email, runs on a schedule, and works across 500+ tools - all from one chat.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0c",
    theme_color: "#0a0a0c",
    categories: ["productivity"],
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/app-icon-1024.png", sizes: "1024x1024", type: "image/png" },
      {
        src: "/app-icon-1024.png",
        sizes: "1024x1024",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    // File-menu and Dock-menu commands in the Mac app (Safari 17.4+).
    shortcuts: [
      { name: "Chat", url: "/dashboard" },
      { name: "Context graph", url: "/dashboard/graph" },
      ...(isHydraConfigured() ? [{ name: "Lab", url: "/dashboard/lab" }] : []),
      { name: "Settings", url: "/dashboard/settings" },
    ],
  };
}
