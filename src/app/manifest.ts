import type { MetadataRoute } from "next";

// The web app manifest. Safari on macOS reads it when someone chooses
// File > Add to Dock: the name, the icon (the PNGs, not apple-touch-icon),
// where the app opens, and which links stay inside it. Everything on this
// origin is in scope, so sign-in, its redirects and every page stay in the
// app; other sites open in the default browser.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "HydraSpace",
    short_name: "HydraSpace",
    description:
      "Run a team of AI agents on one shared context graph. Built on HydraDB, so nothing you or your agents learn gets lost.",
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
      { name: "Lab", url: "/dashboard/lab" },
      { name: "Settings", url: "/dashboard/settings" },
    ],
  };
}
