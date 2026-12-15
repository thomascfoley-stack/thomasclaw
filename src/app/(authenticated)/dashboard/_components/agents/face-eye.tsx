import type { CSSProperties } from "react";
import type { FaceEyes } from "./face-art";

const PUPIL = "#17120F";
const LASH = "#3A2A3A";
const round = (value: number) => Math.round(value * 100) / 100;

interface FaceEyeProps {
  // A document-unique id for this eye's clip.
  id: string;
  cx: number;
  eyes: FaceEyes;
  // The iris's glossy fill, when the eye has one.
  iris: string | null;
  lid: string;
  lidEdge: string;
  // The lower lid, the colour of the face just under the eye.
  under: string;
  // 1 for the eye drawn on the left, -1 for the one on the right.
  side: 1 | -1;
}

// One eye: an eyeball, an iris that moves (face-gaze follows the pointer,
// face-dart glances on its own), an upper lid that blinks and a lower lid
// that rises when the character grins.
export function FaceEye({
  id,
  cx,
  eyes,
  iris,
  lid,
  lidEdge,
  under,
  side,
}: FaceEyeProps) {
  const cy = eyes.y;
  const rx = eyes.r;
  const ry = round(rx * 1.14);
  const disc = round(rx * 0.7);
  const pupil = eyes.pupil ?? "round";
  const irisY = round(cy + ry * 0.06);
  const tilt = (eyes.tilt ?? 0) * side;
  const style: CSSProperties & { "--eye": number; "--lid-rest": string } = {
    "--eye": round(rx / 7.5),
    "--lid-rest": `${round(-(1 - (eyes.sleepy ?? 0)) * 100)}%`,
  };

  return (
    <g
      transform={tilt ? `rotate(${tilt} ${cx} ${cy})` : undefined}
      style={style}
    >
      <g className="face-eye">
        <clipPath id={id}>
          <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
        </clipPath>
        <ellipse
          cx={cx}
          cy={cy}
          rx={rx}
          ry={ry}
          fill={eyes.white ?? "#FFFFFF"}
          stroke="#000"
          strokeOpacity="0.2"
          strokeWidth="0.7"
        />
        <g clipPath={`url(#${id})`}>
          <g className="face-gaze">
            <g className="face-dart">
              {iris && <circle cx={cx} cy={irisY} r={disc} fill={iris} />}
              {pupil === "round" && (
                <circle
                  cx={cx}
                  cy={irisY}
                  r={round(disc * 0.56)}
                  fill={PUPIL}
                />
              )}
              {pupil === "slit" && (
                <ellipse
                  cx={cx}
                  cy={irisY}
                  rx={round(disc * 0.3)}
                  ry={round(disc * 0.82)}
                  fill={PUPIL}
                />
              )}
              <circle
                cx={round(cx - rx * 0.3)}
                cy={round(cy - ry * 0.32)}
                r={round(rx * 0.26)}
                fill="#fff"
              />
              <circle
                cx={round(cx + rx * 0.28)}
                cy={round(cy + ry * 0.3)}
                r={round(rx * 0.12)}
                fill="#fff"
                opacity="0.8"
              />
            </g>
          </g>
          <ellipse
            cx={cx}
            cy={round(cy - ry)}
            rx={round(rx * 1.1)}
            ry={round(ry * 0.42)}
            fill="#000"
            opacity="0.13"
          />
          <g className="face-lid">
            <rect
              x={round(cx - rx - 1)}
              y={round(cy - ry - 1)}
              width={round(rx * 2 + 2)}
              height={round(ry * 2 + 2)}
              fill={lid}
            />
            <path
              d={`M${round(cx - rx - 1)} ${round(cy + ry + 0.5)}H${round(cx + rx + 1)}`}
              stroke={lidEdge}
              strokeWidth="1.3"
            />
          </g>
          <circle
            className="face-squint"
            cx={cx}
            cy={round(cy + ry + rx * 1.7)}
            r={round(rx * 1.7)}
            fill={under}
          />
        </g>
        {eyes.lash && (
          <path
            d={`M${round(cx - side * rx * 0.74)} ${round(cy - ry * 0.7)}L${round(cx - side * rx * 1.3)} ${round(cy - ry * 1.14)}M${round(cx - side * rx * 0.96)} ${round(cy - ry * 0.3)}L${round(cx - side * rx * 1.5)} ${round(cy - ry * 0.58)}`}
            fill="none"
            stroke={LASH}
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        )}
      </g>
    </g>
  );
}
