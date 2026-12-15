import type { ReactNode } from "react";
import type { AgentFace } from "~/server/api/routers/trustclaw/agent/agent-identity";
import type { FaceArt } from "./face-art";

const INK = "#2B1D19";
const TONGUE = "#FF7F93";
const round = (value: number) => Math.round(value * 10) / 10;

// Path data for a circle or an ellipse.
const circle = (cx: number, cy: number, r: number, ry = r) =>
  `M${cx - r} ${cy}a${r} ${ry} 0 1 0 ${r * 2} 0a${r} ${ry} 0 1 0 ${-r * 2} 0Z`;
const ROUND = circle(50, 57, 35, 33);

// Path data for a four-pointed sparkle.
const star = (x: number, y: number, r: number) => {
  const k = round(r * 0.26);
  return `M${x} ${y - r}L${x + k} ${y - k}L${x + r} ${y}L${x + k} ${y + k}L${x} ${y + r}L${x - k} ${y + k}L${x - r} ${y}L${x - k} ${y - k}Z`;
};

// A part drawn on the left, and again mirrored on the right.
const both = (part: ReactNode) => (
  <>
    {part}
    <g transform="translate(100 0) scale(-1 1)">{part}</g>
  </>
);

const nose = (y: number, rx: number, ry: number, fill: string) => (
  <>
    <ellipse cx="50" cy={y} rx={rx} ry={ry} fill={fill} />
    <ellipse
      cx="48.7"
      cy={round(y - ry * 0.38)}
      rx={round(rx * 0.32)}
      ry={round(ry * 0.22)}
      fill="#fff"
      opacity="0.5"
    />
  </>
);

const snout = (y: number, fill: string) => (
  <path
    d={`M46.8 ${y}H53.2L50 ${y + 3.6}Z`}
    fill={fill}
    stroke={fill}
    strokeWidth="1.6"
    strokeLinejoin="round"
  />
);

// The cast: original characters, one entry per AGENT_FACES key.
export const FACE_CAST: Record<AgentFace, FaceArt> = {
  pip: {
    skin: "#F4782B",
    head: ROUND,
    eyes: { y: 54, gap: 14.5, r: 7.6, iris: "#8A4B14" },
    mouth: { y: 74.5, w: 5.5, ink: INK, tongue: TONGUE },
    cheek: { color: "#FF8A7A", x: 25, y: 68 },
    brow: "#B4500F",
    back: (paint) =>
      both(
        <g className="face-ear">
          <path d="M17 44L20 9Q21 5 25 8L46 28Z" fill={paint("#F4782B")} />
          <path d="M23 36L24 17L37 29Z" fill="#FFE9D2" />
          <path d="M20 9Q21 5 25 8L30 13L20 19Z" fill="#3A2620" />
        </g>,
      ),
    marks: () => (
      <path
        d="M10 64C26 58 42 64 50 75C58 64 74 58 90 64V96H10Z"
        fill="#FFF3E4"
      />
    ),
    features: () => nose(68.5, 3.6, 2.6, INK),
  },

  mochi: {
    skin: "#FAFAF7",
    head: ROUND,
    eyes: { y: 55, gap: 14.5, r: 6.2, iris: "#3B2B20", lid: "#2A2A31" },
    mouth: { y: 74, w: 5, ink: "#2A2A31", tongue: TONGUE },
    cheek: { color: "#FF9EAE", x: 26, y: 72 },
    back: (paint) =>
      both(
        <circle
          className="face-ear"
          cx="22"
          cy="29"
          r="11.5"
          fill={paint("#2A2A31")}
        />,
      ),
    marks: () =>
      both(
        <ellipse
          cx="35.5"
          cy="55.5"
          rx="10.5"
          ry="12.5"
          transform="rotate(20 35.5 55.5)"
          fill="#2A2A31"
        />,
      ),
    features: () => nose(67.5, 3.8, 2.7, "#2A2A31"),
  },

  bolt: {
    skin: "#C9D6E6",
    head: "M34 26H66A18 18 0 0 1 84 44V72A18 18 0 0 1 66 90H34A18 18 0 0 1 16 72V44A18 18 0 0 1 34 26Z",
    eyes: {
      y: 55,
      gap: 13,
      r: 6.4,
      iris: null,
      white: "#5CF2FF",
      pupil: "none",
      lid: "#1E2A3D",
    },
    mouth: { y: 77, w: 6, ink: "#4A5A72", teeth: true },
    cheek: { color: "#FF8FA3", x: 27, y: 77 },
    back: (paint) => (
      <>
        <path
          d="M50 27V15"
          stroke="#7F8FA6"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <circle
          className="face-pulse"
          cx="50"
          cy="11"
          r="5.5"
          fill={paint("#FF5D6C")}
        />
        {both(
          <rect
            x="8"
            y="49"
            width="10"
            height="18"
            rx="4"
            fill={paint("#8FA0B8")}
          />,
        )}
      </>
    ),
    marks: () => (
      <rect x="24" y="41" width="52" height="28" rx="13" fill="#1E2A3D" />
    ),
  },

  zuzu: {
    skin: "#8FDD52",
    head: "M50 21C76 21 90 38 88 56C86 76 68 92 50 92C32 92 14 76 12 56C10 38 24 21 50 21Z",
    eyes: {
      y: 55,
      gap: 15.5,
      r: 8.6,
      iris: "#6C4BE0",
      white: "#1A1730",
      pupil: "none",
      tilt: -10,
    },
    mouth: { y: 77, w: 4.5, ink: "#2F6B1F", tongue: TONGUE },
    cheek: { color: "#FF8FB1", x: 26, y: 72 },
    back: (paint) =>
      both(
        <g className="face-sway">
          <path
            d="M36 26Q30 16 27 10"
            fill="none"
            stroke="#6FBF38"
            strokeWidth="3"
            strokeLinecap="round"
          />
          <circle cx="26.5" cy="8.5" r="5" fill={paint("#FF7AD9")} />
        </g>,
      ),
    marks: () => (
      <g fill="#B9F27C">
        <circle cx="50" cy="31" r="3.2" />
        <circle cx="40" cy="35" r="2" />
        <circle cx="60" cy="35" r="2" />
      </g>
    ),
  },

  otto: {
    skin: "#A45BEA",
    head: "M14 58C14 36 30 20 50 20C70 20 86 36 86 58V80a9 9 0 0 1-18 0a9 9 0 0 1-18 0a9 9 0 0 1-18 0a9 9 0 0 1-18 0Z",
    eyes: { y: 53, gap: 14, r: 8, iris: "#4A1F8A" },
    mouth: { y: 69.5, w: 5, ink: "#4A1F7A", tongue: "#FF8FB8" },
    cheek: { color: "#FF8FD0", x: 26, y: 66 },
    back: (paint) =>
      both(
        <path
          className="face-sway"
          d="M18 70C8 72 4 80 7 88C9 92 14 90 13 86C12 82 14 78 20 78Z"
          fill={paint("#8B3FD6")}
        />,
      ),
    marks: () => (
      <g fill="#C99BFF" opacity="0.8">
        <circle cx="29" cy="37" r="4" />
        <circle cx="38" cy="28" r="2.4" />
        <circle cx="71" cy="36" r="3" />
        <circle cx="64" cy="28" r="1.8" />
      </g>
    ),
  },

  pebble: {
    skin: "#2B3550",
    head: ROUND,
    eyes: { y: 55, gap: 12.5, r: 6.6, iris: "#2B3550", lid: "#F1F3F7" },
    mouth: { y: 71, w: 4, ink: "#B85C0E", tongue: TONGUE },
    cheek: { color: "#FF9EAE", x: 22, y: 69 },
    back: (paint) => (
      <g className="face-sway">
        <path
          d="M49 27C44 21 45 14 50 9C51 15 56 17 54 27Z"
          fill={paint("#2B3550")}
        />
        <path d="M54 27C54 21 57 17 62 15C61 20 62 24 59 28Z" fill="#232B42" />
      </g>
    ),
    marks: () => (
      <path
        d="M50 43C43 34 25 38 23 57C21 77 37 91 50 91C63 91 79 77 77 57C75 38 57 34 50 43Z"
        fill="#FCFCFA"
      />
    ),
    features: (paint) => (
      <path
        d="M43 67.5Q50 62.5 57 67.5Q50 73.5 43 67.5Z"
        fill={paint("#FFA62B")}
      />
    ),
  },

  lily: {
    skin: "#5FC546",
    head: circle(50, 62, 37, 28) + circle(30, 36, 14.5) + circle(70, 36, 14.5),
    eyes: { y: 36, gap: 20, r: 9, iris: "#2D3B1E" },
    mouth: { y: 66, w: 13, ink: "#2F6B1F", tongue: TONGUE },
    cheek: { color: "#FF9EAE", x: 28, y: 68 },
    marks: () => <ellipse cx="50" cy="90" rx="27" ry="13" fill="#CDF3A6" />,
    features: () => (
      <g fill="#2F7D22">
        <circle cx="46" cy="56" r="1.1" />
        <circle cx="54" cy="56" r="1.1" />
      </g>
    ),
  },

  bruno: {
    skin: "#A8673A",
    head: ROUND,
    eyes: { y: 53, gap: 14, r: 6.4, iris: "#4A2D1A" },
    mouth: { y: 74.5, w: 5, ink: "#3A241A", tongue: TONGUE },
    cheek: { color: "#FF9478", x: 27, y: 66 },
    brow: "#6E3F1F",
    back: (paint) =>
      both(
        <g className="face-ear">
          <circle cx="23" cy="29" r="11.5" fill={paint("#A8673A")} />
          <circle cx="23.5" cy="30" r="6" fill="#E8BC90" />
        </g>,
      ),
    marks: () => <ellipse cx="50" cy="72" rx="15.5" ry="12" fill="#F1D4AE" />,
    features: () => nose(66, 5, 3.6, "#3A241A"),
  },

  miso: {
    skin: "#8F96BA",
    head: ROUND,
    eyes: { y: 55, gap: 14.5, r: 8, iris: "#5FCB72", pupil: "slit" },
    mouth: { y: 73, w: 5, ink: "#3A3D55", shape: "cat", tongue: TONGUE },
    cheek: { color: "#FF9EC0", x: 27, y: 68 },
    back: (paint) =>
      both(
        <g className="face-ear">
          <path d="M16 46L17 12Q18 7 22 10L44 28Z" fill={paint("#8F96BA")} />
          <path d="M21 38L22 18L36 29Z" fill="#FFB7C9" />
        </g>,
      ),
    marks: () => (
      <>
        <ellipse cx="50" cy="77" rx="17" ry="12" fill="#F4F5FB" />
        <g stroke="#6C7296" strokeWidth="2.6" strokeLinecap="round">
          <path d="M50 26V35" />
          <path d="M42 28L43.5 35" />
          <path d="M58 28L56.5 35" />
        </g>
      </>
    ),
    features: () => (
      <>
        {snout(67.5, "#FF8FA8")}
        <g
          stroke="#FFFFFF"
          strokeOpacity="0.85"
          strokeWidth="0.9"
          strokeLinecap="round"
        >
          <path d="M30 72L17 69" />
          <path d="M30 75L17 77" />
          <path d="M70 72L83 69" />
          <path d="M70 75L83 77" />
        </g>
      </>
    ),
  },

  biscuit: {
    skin: "#EBBB78",
    head: ROUND,
    eyes: { y: 53, gap: 14, r: 6.8, iris: "#5A3418" },
    mouth: { y: 75, w: 5.5, ink: INK, tongue: TONGUE },
    cheek: { color: "#FF9478", x: 27, y: 68 },
    brow: "#B37A3A",
    marks: () => (
      <>
        <ellipse cx="36" cy="53" rx="11.5" ry="12.5" fill="#B97A45" />
        <ellipse cx="50" cy="73.5" rx="16.5" ry="12.5" fill="#FFF6E8" />
      </>
    ),
    features: () => nose(66.5, 5.2, 3.8, INK),
    front: (paint) =>
      both(
        <path
          className="face-flop"
          d="M24 30C10 28 5 48 9 66C11 76 22 77 25 66C27 56 31 42 33 33Z"
          fill={paint("#9C5B2E")}
        />,
      ),
  },

  clover: {
    skin: "#FBF1EE",
    head: circle(50, 64, 31, 28),
    eyes: { y: 61, gap: 12.5, r: 6.6, iris: "#7A4A3A" },
    mouth: { y: 74.5, w: 4, ink: "#C9697F", tongue: TONGUE, teeth: true },
    cheek: { color: "#FFA9BD", x: 21, y: 71 },
    back: (paint) =>
      both(
        <g className="face-ear">
          <ellipse
            cx="36"
            cy="25"
            rx="8.5"
            ry="21"
            transform="rotate(-9 36 25)"
            fill={paint("#FBF1EE")}
            stroke="#C9B3AE"
            strokeWidth="0.8"
          />
          <ellipse
            cx="36"
            cy="26"
            rx="4.2"
            ry="15"
            transform="rotate(-9 36 26)"
            fill="#FFB7C9"
          />
        </g>,
      ),
    features: () => (
      <>
        {snout(68.6, "#FF8FA8")}
        <rect
          x="47.4"
          y="76.6"
          width="5.2"
          height="4.4"
          rx="1.3"
          fill="#fff"
          stroke="#DCC6C1"
          strokeWidth="0.5"
        />
        <path d="M50 76.8V80.8" stroke="#DCC6C1" strokeWidth="0.5" />
      </>
    ),
  },

  ember: {
    skin: "#7D5CE2",
    head: ROUND,
    eyes: { y: 51, gap: 14.5, r: 7.6, iris: "#FFB020", pupil: "slit" },
    mouth: { y: 78, w: 8, ink: "#3B2494", tongue: TONGUE, teeth: true },
    cheek: { color: "#FF8FD0", x: 28, y: 66 },
    brow: "#5B3FC4",
    back: (paint) => (
      <>
        {both(
          <path
            d="M22 36C19 24 23 13 32 8C31 18 35 25 41 29Z"
            fill={paint("#FFC53D")}
          />,
        )}
        {both(
          <path
            className="face-fin"
            d="M17 48L3 42L8 53L2 60L15 64Z"
            fill={paint("#2ED3B7")}
          />,
        )}
      </>
    ),
    marks: () => (
      <>
        <ellipse cx="50" cy="76" rx="21" ry="14" fill="#B7A2FF" />
        <g fill="#5B3FC4">
          <circle cx="50" cy="31" r="2.2" />
          <circle cx="43" cy="35" r="1.6" />
          <circle cx="57" cy="35" r="1.6" />
        </g>
      </>
    ),
    features: () => (
      <>
        <g fill="#4A2FA8">
          <ellipse cx="45.5" cy="68.5" rx="1.4" ry="1" />
          <ellipse cx="54.5" cy="68.5" rx="1.4" ry="1" />
        </g>
        <g fill="#fff">
          <path d="M43.4 80.7L44.9 84.4L46.4 81.2Z" />
          <path d="M56.6 80.7L55.1 84.4L53.6 81.2Z" />
        </g>
      </>
    ),
  },

  nova: {
    skin: "#FBF7FF",
    head: circle(50, 63, 31, 28),
    eyes: { y: 62, gap: 13, r: 7, iris: "#8B5CF6", lash: true },
    mouth: { y: 77, w: 4.2, ink: "#B86A9E", tongue: TONGUE },
    cheek: { color: "#FF9ED2", x: 22, y: 72 },
    back: (paint) => (
      <>
        <circle cx="22" cy="46" r="12" fill={paint("#FF8FC7")} />
        <circle cx="18" cy="62" r="11" fill={paint("#7CC4FF")} />
        <circle cx="23" cy="77" r="9.5" fill={paint("#FFD86B")} />
        {both(
          <g className="face-ear">
            <path
              d="M27 46L28 23L43 38Z"
              fill={paint("#FBF7FF")}
              stroke="#C9BDD8"
              strokeWidth="0.8"
              strokeLinejoin="round"
            />
            <path d="M30 42L31 29L39 37Z" fill="#FFB7DA" />
          </g>,
        )}
      </>
    ),
    features: () => (
      <g fill="#D9C2EA">
        <circle cx="47.4" cy="71.5" r="0.9" />
        <circle cx="52.6" cy="71.5" r="0.9" />
      </g>
    ),
    front: (paint) => (
      <>
        <path d="M43.5 39L50 5L56.5 39Z" fill={paint("#FFD257")} />
        <g stroke="#E0A21F" strokeWidth="1.3" strokeLinecap="round">
          <path d="M45.6 30L54.2 26" />
          <path d="M47.2 22L53 19.4" />
          <path d="M48.6 14.4L51.6 13" />
        </g>
        <path
          d="M33 44C36 33 48 32 57 37C53 39 51 45 45 47C40 48.5 35 48 33 44Z"
          fill={paint("#FF8FC7")}
        />
        <path className="face-pulse" d={star(70, 15, 7)} fill="#FFE27A" />
      </>
    ),
  },

  koko: {
    skin: "#A7AEBD",
    head: ROUND,
    eyes: { y: 54, gap: 15.5, r: 5.6, iris: "#3A2B20" },
    mouth: { y: 79.5, w: 4, ink: "#2E3038", tongue: TONGUE },
    cheek: { color: "#FF9EAE", x: 26, y: 68 },
    back: (paint) =>
      both(
        <g className="face-ear">
          <circle cx="19" cy="35" r="15.5" fill={paint("#A7AEBD")} />
          <circle cx="19.5" cy="36" r="9.5" fill="#F3F1EE" />
        </g>,
      ),
    marks: () => <ellipse cx="50" cy="90" rx="15" ry="8" fill="#DCE0E8" />,
    features: (paint) => (
      <ellipse cx="50" cy="66.5" rx="6.2" ry="8.2" fill={paint("#2E3038")} />
    ),
  },

  axel: {
    skin: "#FFA3C4",
    head: circle(50, 58, 35, 30),
    eyes: {
      y: 54,
      gap: 19,
      r: 4.6,
      iris: null,
      white: "#2B1D29",
      pupil: "none",
    },
    mouth: { y: 63, w: 12, ink: "#B83265", tongue: "#FF5E8E" },
    cheek: { color: "#FF6FA0", x: 27, y: 66 },
    back: (paint) =>
      both(
        <g className="face-fin">
          <ellipse
            cx="13"
            cy="38"
            rx="11"
            ry="4.6"
            transform="rotate(32 13 38)"
            fill={paint("#E8477F")}
          />
          <ellipse cx="8" cy="55" rx="11" ry="4.6" fill={paint("#E8477F")} />
          <ellipse
            cx="13"
            cy="72"
            rx="11"
            ry="4.6"
            transform="rotate(-32 13 72)"
            fill={paint("#E8477F")}
          />
        </g>,
      ),
    marks: () => (
      <>
        <ellipse cx="50" cy="90" rx="24" ry="12" fill="#FFD3E3" />
        <g fill="#F2789F">
          <circle cx="36" cy="38" r="1.3" />
          <circle cx="42" cy="34" r="1" />
          <circle cx="64" cy="38" r="1.3" />
          <circle cx="58" cy="34" r="1" />
        </g>
      </>
    ),
  },

  prickle: {
    skin: "#4BB86C",
    head: "M50 22C66 22 78 34 78 50V72C78 84 68 92 50 92C32 92 22 84 22 72V50C22 34 34 22 50 22Z",
    eyes: { y: 56, gap: 11.5, r: 6.6, iris: "#1F5A33" },
    mouth: { y: 71, w: 5, ink: "#1F5A33", tongue: TONGUE },
    cheek: { color: "#FF9EAE", x: 20, y: 68 },
    back: (paint) =>
      both(
        <path
          d="M25 72H14A6 6 0 0 1 8 66V54A5 5 0 0 1 18 54V62H25Z"
          fill={paint("#3FA55E")}
        />,
      ),
    marks: () => (
      <>
        <g
          fill="none"
          stroke="#8ADBA0"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.7"
        >
          <path d="M34 29C31 44 31 72 34 88" />
          <path d="M50 24V40" />
          <path d="M50 82V90" />
          <path d="M66 29C69 44 69 72 66 88" />
        </g>
        <g stroke="#F4FFF0" strokeWidth="1" strokeLinecap="round">
          <path d="M27 40L24 38M27 40L24 42" />
          <path d="M73 40L76 38M73 40L76 42" />
          <path d="M26 82L23 80M26 82L23 84" />
          <path d="M74 82L77 80M74 82L77 84" />
          <path d="M42 30L40 27M42 30L44 27" />
        </g>
      </>
    ),
    front: (paint) => (
      <g className="face-sway">
        {[0, 72, 144, 216, 288].map((turn) => (
          <circle
            key={turn}
            cx="61"
            cy="16.5"
            r="4.4"
            transform={`rotate(${turn} 61 22)`}
            fill={paint("#FF7FB0")}
          />
        ))}
        <circle cx="61" cy="22" r="3.2" fill={paint("#FFD257")} />
      </g>
    ),
  },

  luna: {
    skin: "#FFE7A0",
    head: circle(50, 56, 34),
    eyes: {
      y: 56,
      gap: 13,
      r: 7,
      iris: "#6B5B95",
      lash: true,
      sleepy: 0.36,
    },
    mouth: { y: 72, w: 5, ink: "#A8741F", tongue: TONGUE },
    cheek: { color: "#FF9E8A", x: 25, y: 68 },
    marks: () => (
      <g fill="#F0CF74">
        <circle cx="31" cy="36" r="6.5" />
        <circle cx="67" cy="33" r="4" />
        <circle cx="73" cy="77" r="5" />
        <circle cx="34" cy="82" r="3.2" />
        <circle cx="52" cy="27" r="2.2" />
      </g>
    ),
    front: () => (
      <g fill="#FFD257">
        <path className="face-pulse" d={star(87, 21, 7)} />
        <path className="face-pulse" d={star(12, 33, 4.5)} />
      </g>
    ),
  },

  drift: {
    skin: "#EEF6FF",
    head:
      circle(50, 66, 33, 22) +
      circle(27, 62, 15) +
      circle(73, 62, 15) +
      circle(39, 45, 17) +
      circle(61, 42, 19),
    eyes: { y: 61, gap: 12, r: 6.4, iris: "#4A78C2" },
    mouth: { y: 74, w: 4.6, ink: "#5B7FB5", tongue: TONGUE },
    cheek: { color: "#FF9EBC", x: 22, y: 70 },
    back: (paint) => (
      <g className="face-pulse">
        <circle cx="76" cy="29" r="13" fill={paint("#FFD257")} />
      </g>
    ),
  },

  gourdy: {
    skin: "#FF8B1F",
    head: circle(50, 60, 37, 30),
    eyes: { y: 57, gap: 14, r: 7.2, iris: "#5A3210" },
    mouth: { y: 74, w: 7, ink: "#7A3B06", tongue: TONGUE },
    cheek: { color: "#FF5E3A", x: 28, y: 69 },
    back: (paint) => (
      <>
        <path
          d="M45 34C45 25 43 19 49 13L56 16C52 21 54 27 55 34Z"
          fill={paint("#6B8F3A")}
        />
        <g className="face-sway">
          <path
            d="M56 25C62 16 72 16 77 22C70 29 62 29 56 25Z"
            fill={paint("#58B04F")}
          />
          <path
            d="M44 25C36 23 34 15 40 12"
            fill="none"
            stroke="#58B04F"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </g>
      </>
    ),
    marks: () => (
      <g
        fill="none"
        stroke="#E0680A"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.55"
      >
        <path d="M35 34C25 48 25 74 35 87" />
        <path d="M65 34C75 48 75 74 65 87" />
        <path d="M22 44C16 54 16 68 22 78" />
        <path d="M78 44C84 54 84 68 78 78" />
      </g>
    ),
  },

  saffron: {
    skin: "#FFA63D",
    head: ROUND,
    eyes: { y: 54, gap: 14, r: 7, iris: "#C9820E" },
    mouth: { y: 74.5, w: 5, ink: "#3B2418", shape: "cat", tongue: TONGUE },
    cheek: { color: "#FF8A6B", x: 27, y: 68 },
    back: (paint) =>
      both(
        <g className="face-ear">
          <circle cx="24" cy="29" r="10.5" fill={paint("#FFA63D")} />
          <circle cx="24.5" cy="30" r="5.5" fill="#3B2418" />
        </g>,
      ),
    marks: () => (
      <>
        <ellipse cx="50" cy="77" rx="18" ry="12.5" fill="#FFF6E6" />
        <g fill="#3B2418">
          <path d="M50 24L46.8 37L50 34.5L53.2 37Z" />
          {both(
            <>
              <path d="M39 26.5L40 37L43.5 33Z" />
              <path d="M14 50L27 53.5L15.5 57.5Z" />
              <path d="M16 63L28 63.5L19 69Z" />
            </>,
          )}
        </g>
      </>
    ),
    features: () => snout(67.5, "#E8667A"),
  },

  nori: {
    skin: "#58B5E8",
    head: circle(50, 63, 33, 28),
    eyes: { y: 61, gap: 15.5, r: 5.6, iris: "#1F3E5A" },
    mouth: { y: 72, w: 6, ink: "#1F5E8A", tongue: TONGUE },
    cheek: { color: "#FF9EB8", x: 25, y: 70 },
    back: (paint) =>
      both(
        <path
          className="face-fin"
          d="M19 72C9 70 4 76 5 84C12 86 18 82 22 78Z"
          fill={paint("#3F9BD1")}
        />,
      ),
    marks: () => (
      <>
        <ellipse cx="50" cy="92" rx="27" ry="14" fill="#E2F4FF" />
        <g fill="#3F97CC" opacity="0.7">
          <circle cx="28" cy="48" r="2" />
          <circle cx="34" cy="42" r="1.4" />
          <circle cx="72" cy="47" r="1.8" />
          <circle cx="66" cy="41" r="1.2" />
        </g>
      </>
    ),
    front: (paint) => (
      <>
        <path d="M45.5 41L54 4L55.5 41Z" fill={paint("#FFF1C9")} />
        <g stroke="#E3C27A" strokeWidth="1.2" strokeLinecap="round">
          <path d="M47.6 33L54.6 30" />
          <path d="M49.4 25L54.3 23" />
          <path d="M51.2 17L54 15.8" />
        </g>
      </>
    ),
  },

  honey: {
    skin: "#FFD23F",
    head: ROUND,
    eyes: { y: 57, gap: 13, r: 7.4, iris: "#4A3423" },
    mouth: { y: 73, w: 5, ink: "#6B4A12", tongue: TONGUE },
    cheek: { color: "#FF9A6B", x: 26, y: 69 },
    back: (paint) => (
      <>
        {both(
          <g transform="rotate(-28 17 36)">
            <ellipse
              className="face-flutter"
              cx="17"
              cy="36"
              rx="12"
              ry="17"
              fill="#E3F6FF"
              fillOpacity="0.9"
              stroke="#A9D8F2"
              strokeWidth="0.8"
            />
          </g>,
        )}
        {both(
          <g className="face-sway">
            <path
              d="M41 27Q37 17 33 12"
              fill="none"
              stroke="#4A3423"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="32.5" cy="10.5" r="3.6" fill={paint("#4A3423")} />
          </g>,
        )}
      </>
    ),
    marks: () => (
      <g fill="#4A3423">
        <path d="M10 48C18 28 34 20 50 20C66 20 82 28 90 48C76 38 64 35 50 35C36 35 24 38 10 48Z" />
        <path d="M18 84Q50 96 82 84V96H18Z" />
      </g>
    ),
  },

  mellow: {
    skin: "#B59879",
    head: ROUND,
    eyes: {
      y: 57,
      gap: 13.5,
      r: 5,
      iris: "#3A2A1E",
      sleepy: 0.3,
      lid: "#5E4634",
    },
    mouth: { y: 74, w: 6.5, ink: "#4A3628", tongue: TONGUE },
    cheek: { color: "#F49A84", x: 23, y: 71 },
    back: () => (
      <g
        className="face-sway"
        fill="none"
        stroke="#9C7F60"
        strokeWidth="2.4"
        strokeLinecap="round"
      >
        <path d="M47 27Q46 18 42 15" />
        <path d="M51 26Q52 17 56 14" />
      </g>
    ),
    marks: () => (
      <>
        <ellipse cx="50" cy="61" rx="27" ry="23.5" fill="#F3E4CD" />
        {both(
          <ellipse
            cx="35.5"
            cy="58"
            rx="10.5"
            ry="6.6"
            transform="rotate(-22 35.5 58)"
            fill="#5E4634"
          />,
        )}
      </>
    ),
    features: () => nose(67.5, 4.4, 3, "#4A3628"),
  },

  sunny: {
    skin: "#FFC84A",
    head: circle(50, 58, 28, 26.5),
    eyes: { y: 55, gap: 11.5, r: 5.8, iris: "#7A4A12" },
    mouth: { y: 72.5, w: 4.4, ink: "#5A2E12", shape: "cat", tongue: TONGUE },
    cheek: { color: "#FF9A6B", x: 20, y: 66 },
    brow: "#C8861A",
    back: (paint) => (
      <>
        {Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * Math.PI * 2;
          return (
            <circle
              key={index}
              cx={round(50 + Math.cos(angle) * 30)}
              cy={round(57 + Math.sin(angle) * 29)}
              r="11.5"
              fill={paint("#E5761F")}
            />
          );
        })}
        <circle cx="50" cy="57" r="33" fill="#C95F12" />
        {both(
          <g className="face-ear">
            <circle cx="29" cy="35" r="7.5" fill={paint("#FFC84A")} />
            <circle cx="29.3" cy="35.6" r="4" fill="#FFE9B5" />
          </g>,
        )}
      </>
    ),
    marks: () => <ellipse cx="50" cy="71" rx="13" ry="9.5" fill="#FFF2D8" />,
    features: () => snout(64.5, "#7A3E1D"),
  },
};
