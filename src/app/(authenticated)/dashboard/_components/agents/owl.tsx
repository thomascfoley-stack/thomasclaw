import { useId } from "react";
import type { AgentOutfit } from "~/server/api/routers/trustclaw/agent/agent-identity";

const GOLD = "#E8B923";
const INK = "#1F2937";
const BEAK = "#F2A33A";

interface OwlProps {
  // The owl's feather colour (a hex from the agent palette).
  color: string;
  outfit: AgentOutfit[];
  size: number;
}

// An agent's owl. Parts carry class names (owl-head, owl-eye, owl-pupils,
// owl-wing-l/r) that the animations in globals.css hook onto.
export function Owl({ color, outfit, size }: OwlProps) {
  const clip = useId();
  const has = (piece: AgentOutfit) => outfit.includes(piece);
  const suit = has("suit");
  const dressed = suit || has("jacket");

  return (
    <svg
      viewBox="0 -9 48 57"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className="shrink-0 overflow-visible"
    >
      <defs>
        <clipPath id={clip}>
          <ellipse cx="24" cy="28" rx="15" ry="17" />
        </clipPath>
      </defs>

      <ellipse cx="19" cy="45.4" rx="3" ry="1.6" fill={BEAK} />
      <ellipse cx="29" cy="45.4" rx="3" ry="1.6" fill={BEAK} />

      <ellipse cx="24" cy="28" rx="15" ry="17" fill={color} />
      <ellipse cx="24" cy="35" rx="8.5" ry="9" fill="#fff" opacity="0.28" />

      {dressed && (
        <g clipPath={`url(#${clip})`}>
          <path
            d="M5 29.5 L24 31.5 L43 29.5 L43 48 L5 48 Z"
            fill={suit ? INK : "#7C4A21"}
          />
          <path
            d="M24 31.5 L18.5 48 L29.5 48 Z"
            fill={suit ? "#F8FAFC" : "#FDE9C9"}
          />
          <path
            d="M24 31.5 L15.5 29.8 L19.6 38.5 Z"
            fill="#000"
            opacity="0.28"
          />
          <path
            d="M24 31.5 L32.5 29.8 L28.4 38.5 Z"
            fill="#000"
            opacity="0.28"
          />
          {suit ? (
            <path d="M24 32.2 L22.2 35.2 L24 43 L25.8 35.2 Z" fill="#DC2626" />
          ) : (
            <>
              <circle cx="24" cy="39.5" r="0.9" fill={GOLD} />
              <circle cx="24" cy="43.2" r="0.9" fill={GOLD} />
            </>
          )}
        </g>
      )}

      <ellipse
        className="owl-wing-l"
        cx="10.3"
        cy="31"
        rx="3.3"
        ry="8.2"
        fill={dressed ? (suit ? INK : "#7C4A21") : color}
      />
      <ellipse
        className="owl-wing-l"
        cx="10.3"
        cy="31"
        rx="3.3"
        ry="8.2"
        fill="#000"
        opacity="0.18"
      />
      <ellipse
        className="owl-wing-r"
        cx="37.7"
        cy="31"
        rx="3.3"
        ry="8.2"
        fill={dressed ? (suit ? INK : "#7C4A21") : color}
      />
      <ellipse
        className="owl-wing-r"
        cx="37.7"
        cy="31"
        rx="3.3"
        ry="8.2"
        fill="#000"
        opacity="0.18"
      />

      {has("chain") && (
        <g>
          <path
            d="M14.5 31.5 Q24 43 33.5 31.5"
            fill="none"
            stroke={GOLD}
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeDasharray="0.2 2.5"
          />
          <circle cx="24" cy="38.4" r="2.5" fill={GOLD} />
          <circle cx="24" cy="38.4" r="1.1" fill="#fff" opacity="0.55" />
        </g>
      )}

      <g className="owl-head">
        <path d="M10.5 17 L13 5 L20.5 12.5 Z" fill={color} />
        <path d="M37.5 17 L35 5 L27.5 12.5 Z" fill={color} />

        <g className="owl-eye">
          <circle cx="17.5" cy="21" r="6.3" fill="#fff" />
          <circle cx="30.5" cy="21" r="6.3" fill="#fff" />
          <g className="owl-pupils">
            <circle cx="18.2" cy="21.5" r="2.7" fill="#1C1917" />
            <circle cx="29.8" cy="21.5" r="2.7" fill="#1C1917" />
            <circle cx="19.1" cy="20.5" r="0.9" fill="#fff" />
            <circle cx="30.7" cy="20.5" r="0.9" fill="#fff" />
          </g>
        </g>

        <path d="M21.6 25 L26.4 25 L24 29.4 Z" fill={BEAK} />
        {has("grill") && (
          <g>
            <rect
              x="20.8"
              y="29.3"
              width="6.4"
              height="2.6"
              rx="0.8"
              fill={GOLD}
            />
            <path
              d="M22.9 29.3v2.6M25.1 29.3v2.6"
              stroke="#9A7B0A"
              strokeWidth="0.5"
            />
          </g>
        )}

        {has("monocle") && (
          <g>
            <circle
              cx="30.5"
              cy="21"
              r="7.4"
              fill="none"
              stroke={GOLD}
              strokeWidth="1.5"
            />
            <path
              d="M36.9 24.8 Q40 31 37.6 37"
              fill="none"
              stroke={GOLD}
              strokeWidth="0.9"
            />
          </g>
        )}

        {has("tophat") && (
          <g>
            <rect x="16" y="-8" width="16" height="15" rx="1.5" fill={INK} />
            <rect x="16" y="2.6" width="16" height="3" fill="#DC2626" />
            <rect x="11" y="6" width="26" height="3.2" rx="1.6" fill={INK} />
          </g>
        )}
        {has("cap") && (
          <g>
            <path d="M12.5 9.6 Q24 -7.5 35.5 9.6 Z" fill="#2563EB" />
            <rect
              x="30"
              y="7.2"
              width="14"
              height="3"
              rx="1.5"
              fill="#1D4ED8"
            />
            <circle cx="24" cy="0.6" r="1.2" fill="#1D4ED8" />
          </g>
        )}
      </g>

      {has("cane") && (
        <g>
          <path
            d="M42.6 46.5 L42.6 26 Q42.6 20.6 46.4 22.6"
            fill="none"
            stroke="#6B4423"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="42.6" cy="46.6" r="1.1" fill={GOLD} />
        </g>
      )}
    </svg>
  );
}
