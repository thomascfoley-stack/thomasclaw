"use client";

import { useId, useRef } from "react";
import type { AgentFace } from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { Paint } from "./face-art";
import { FACE_CAST } from "./face-cast";
import { FaceEye } from "./face-eye";
import { FaceMouth } from "./face-mouth";
import { tone } from "./face-tone";
import { useFaceGaze } from "./use-face-gaze";

const round = (value: number) => Math.round(value * 100) / 100;

interface FaceProps {
  face: AgentFace;
  size: number;
}

// One of the cast: a glossy character head. Its parts carry class names
// (face-head, face-lid, face-dart, face-grin, face-ear...) that the
// animations in globals.css hook onto, and its eyes follow the pointer.
export function Face({ face, size }: FaceProps) {
  const uid = useId();
  const ref = useRef<SVGSVGElement>(null);
  useFaceGaze(ref);
  const art = FACE_CAST[face];

  // Every colour the art paints with gets one gradient, defined below.
  const paints = new Map<string, string>();
  const paint: Paint = (hex) => {
    const known = paints.get(hex);
    if (known) return `url(#${known})`;
    const id = `${uid}p${paints.size}`;
    paints.set(hex, id);
    return `url(#${id})`;
  };
  const skin = paint(art.skin);
  const iris = art.eyes.iris ? paint(art.eyes.iris) : null;
  const back = art.back?.(paint);
  const marks = art.marks?.(paint);
  const features = art.features?.(paint);
  const front = art.front?.(paint);

  const { eyes, cheek } = art;
  const lid = eyes.lid ?? tone(art.skin, -0.14);
  const lidEdge = tone(lid, -0.45);
  const under = eyes.lid ?? tone(art.skin, -0.04);
  const browY = round(eyes.y - eyes.r * 1.14 - 3.2);
  const eyeX = [50 - eyes.gap, 50 + eyes.gap] as const;

  return (
    <svg
      ref={ref}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className="agent-face shrink-0 overflow-visible"
    >
      <defs>
        {Array.from(paints, ([hex, id]) => (
          <radialGradient key={id} id={id} cx="0.36" cy="0.26" r="0.92">
            <stop offset="0" stopColor={tone(hex, 0.3)} />
            <stop offset="0.5" stopColor={hex} />
            <stop offset="1" stopColor={tone(hex, -0.28)} />
          </radialGradient>
        ))}
        <radialGradient id={`${uid}s`} cx="0.5" cy="0.44" r="0.6">
          <stop offset="0.66" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.3" />
        </radialGradient>
        <radialGradient id={`${uid}g`} cx="0.3" cy="0.2" r="0.42">
          <stop offset="0" stopColor="#fff" stopOpacity="0.7" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}k`} cx="0.3" cy="0.17" r="0.1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0.8" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        {cheek && (
          <radialGradient id={`${uid}c`}>
            <stop offset="0" stopColor={cheek.color} stopOpacity="0.95" />
            <stop offset="1" stopColor={cheek.color} stopOpacity="0" />
          </radialGradient>
        )}
        <clipPath id={`${uid}h`}>
          <path d={art.head} />
        </clipPath>
      </defs>

      <ellipse cx="50" cy="95.5" rx="22" ry="3" fill="#000" opacity="0.16" />
      <g className="face-head">
        <g className="face-back">{back}</g>
        <path
          d={art.head}
          fill="none"
          stroke={tone(art.skin, -0.42)}
          strokeOpacity="0.55"
          strokeWidth="1.6"
        />
        <path d={art.head} fill={skin} />
        <g clipPath={`url(#${uid}h)`}>
          {marks}
          <path d={art.head} fill={`url(#${uid}s)`} />
          <path d={art.head} fill={`url(#${uid}g)`} />
          <path d={art.head} fill={`url(#${uid}k)`} />
        </g>
        <g className="face-look">
          <g className="face-glance">
            {cheek &&
              [50 - cheek.x, 50 + cheek.x].map((cx) => (
                <ellipse
                  key={cx}
                  className="face-cheek"
                  cx={cx}
                  cy={cheek.y}
                  rx="6.2"
                  ry="4.4"
                  fill={`url(#${uid}c)`}
                />
              ))}
            <FaceEye
              id={`${uid}l`}
              cx={eyeX[0]}
              eyes={eyes}
              iris={iris}
              lid={lid}
              lidEdge={lidEdge}
              under={under}
              side={1}
            />
            <FaceEye
              id={`${uid}r`}
              cx={eyeX[1]}
              eyes={eyes}
              iris={iris}
              lid={lid}
              lidEdge={lidEdge}
              under={under}
              side={-1}
            />
            {art.brow && (
              <g
                fill="none"
                stroke={art.brow}
                strokeWidth="2"
                strokeLinecap="round"
              >
                <path
                  className="face-brow face-brow-l"
                  d={`M${round(eyeX[0] - eyes.r)} ${round(browY + 1.2)}Q${eyeX[0]} ${round(browY - 2)} ${round(eyeX[0] + eyes.r * 0.9)} ${browY}`}
                />
                <path
                  className="face-brow face-brow-r"
                  d={`M${round(eyeX[1] - eyes.r * 0.9)} ${browY}Q${eyeX[1]} ${round(browY - 2)} ${round(eyeX[1] + eyes.r)} ${round(browY + 1.2)}`}
                />
              </g>
            )}
            {features}
            <FaceMouth id={`${uid}m`} mouth={art.mouth} />
          </g>
        </g>
        {front}
      </g>
    </svg>
  );
}
