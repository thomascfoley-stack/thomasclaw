import { cn } from "~/lib/utils";

interface HydraLogoProps {
  size?: number;
  className?: string;
}

// The HydraDB emblem from the brand's logo files, drawn in the current text
// colour so a parent decides between the orange, black and white versions.
export function HydraLogo({ size = 40, className }: HydraLogoProps) {
  return (
    <svg
      viewBox="0 0 440.37 425.76"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="HydraSpace"
      fill="currentColor"
      width={size}
      height={size}
      className={cn("text-primary shrink-0", className)}
    >
      <rect x="0" width="112.07" height="146.5" />
      <rect x="328.29" y="286.33" width="112.07" height="139.43" />
      <path d="M220.18,310.04v-97.16H52.3C23.47,212.88,0,236.34,0,265.18v160.58h112.07v-101.93c0-7.6,6.19-13.78,13.78-13.78h94.33Z" />
      <path d="M440.37,160.58V0h-112.07v101.94c0,7.6-6.18,13.78-13.78,13.78h-94.33v97.16h167.89c28.83,0,52.29-23.46,52.29-52.3" />
    </svg>
  );
}
