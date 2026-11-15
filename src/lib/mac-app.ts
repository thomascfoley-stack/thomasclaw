// Where the viewer is, as far as the HydraSpace Mac app goes. Pure, so the
// install card's wording follows from these rules alone.
export type MacAppPlace =
  // Already inside the app added to the Dock (or any installed web app).
  | "in_app"
  // Safari on a Mac: File > Add to Dock is one step away.
  | "safari_mac"
  // Another browser on a Mac: the app is added from Safari.
  | "other_browser_mac"
  // Not a Mac: nothing to offer.
  | "not_mac";

export function macAppPlace(viewer: {
  userAgent: string;
  standalone: boolean;
  maxTouchPoints: number;
}): MacAppPlace {
  if (viewer.standalone) return "in_app";
  // iPads report a Mac user agent; they are the ones with touch points.
  const mac =
    viewer.userAgent.includes("Macintosh") && viewer.maxTouchPoints <= 1;
  if (!mac) return "not_mac";
  const safari =
    /Version\/[\d.]+.*Safari\//.test(viewer.userAgent) &&
    !/(Chrome|Chromium|Edg|OPR|Firefox|Arc)\//.test(viewer.userAgent);
  return safari ? "safari_mac" : "other_browser_mac";
}
