import type { AvatarRig } from "~/lib/live-avatar/rig";
import type { AgentPortrait } from "~/server/api/routers/trustclaw/agent/agent-identity";

// Where a painted character's picture is served from.
export const portraitSrc = (key: AgentPortrait) =>
  `/images/portraits/${key}.webp`;

// Where the moving parts of each painted character are, placed by hand. The
// avatar engine brings them to life exactly as it does an uploaded picture.
export const PORTRAIT_RIGS: Record<AgentPortrait, AvatarRig> = {
  "captain-pip": {
    head: {
      cx: 0.52,
      cy: 0.45,
      rx: 0.24,
      ry: 0.25,
    },
    eyes: [
      {
        cx: 0.425,
        cy: 0.44,
        rx: 0.055,
        ry: 0.05,
      },
      {
        cx: 0.62,
        cy: 0.435,
        rx: 0.055,
        ry: 0.05,
      },
    ],
    mouth: {
      cx: 0.54,
      cy: 0.595,
      rx: 0.09,
      ry: 0.04,
    },
    nose: {
      cx: 0.535,
      cy: 0.51,
      rx: 0.035,
      ry: 0.03,
    },
    sways: [
      {
        label: "Left curls",
        cx: 0.25,
        cy: 0.4,
        rx: 0.07,
        ry: 0.1,
        ax: 0.33,
        ay: 0.4,
      },
      {
        label: "Right curls",
        cx: 0.8,
        cy: 0.42,
        rx: 0.07,
        ry: 0.1,
        ax: 0.72,
        ay: 0.42,
      },
      {
        label: "Scarf",
        cx: 0.33,
        cy: 0.88,
        rx: 0.09,
        ry: 0.08,
        ax: 0.4,
        ay: 0.78,
      },
    ],
    energy: 1,
  },
  "queen-lumi": {
    head: {
      cx: 0.51,
      cy: 0.38,
      rx: 0.19,
      ry: 0.24,
    },
    eyes: [
      {
        cx: 0.41,
        cy: 0.385,
        rx: 0.055,
        ry: 0.04,
      },
      {
        cx: 0.605,
        cy: 0.385,
        rx: 0.055,
        ry: 0.04,
      },
    ],
    mouth: {
      cx: 0.51,
      cy: 0.53,
      rx: 0.075,
      ry: 0.025,
    },
    nose: {
      cx: 0.51,
      cy: 0.46,
      rx: 0.03,
      ry: 0.03,
    },
    sways: [
      {
        label: "Left braid",
        cx: 0.22,
        cy: 0.75,
        rx: 0.09,
        ry: 0.2,
        ax: 0.25,
        ay: 0.5,
      },
      {
        label: "Right braid",
        cx: 0.78,
        cy: 0.78,
        rx: 0.09,
        ry: 0.2,
        ax: 0.75,
        ay: 0.5,
      },
    ],
    energy: 1,
  },
  "professor-bloop": {
    head: {
      cx: 0.52,
      cy: 0.3,
      rx: 0.24,
      ry: 0.27,
    },
    eyes: [
      {
        cx: 0.41,
        cy: 0.37,
        rx: 0.05,
        ry: 0.045,
      },
      {
        cx: 0.63,
        cy: 0.37,
        rx: 0.05,
        ry: 0.045,
      },
    ],
    mouth: {
      cx: 0.52,
      cy: 0.525,
      rx: 0.07,
      ry: 0.02,
    },
    nose: null,
    sways: [
      {
        label: "Arm",
        cx: 0.85,
        cy: 0.85,
        rx: 0.1,
        ry: 0.1,
        ax: 0.72,
        ay: 0.82,
      },
      {
        label: "Arm",
        cx: 0.2,
        cy: 0.9,
        rx: 0.1,
        ry: 0.08,
        ax: 0.35,
        ay: 0.88,
      },
    ],
    energy: 1,
  },
  zippa: {
    head: {
      cx: 0.51,
      cy: 0.4,
      rx: 0.2,
      ry: 0.2,
    },
    eyes: [
      {
        cx: 0.41,
        cy: 0.405,
        rx: 0.05,
        ry: 0.05,
      },
      {
        cx: 0.6,
        cy: 0.405,
        rx: 0.05,
        ry: 0.05,
      },
    ],
    mouth: {
      cx: 0.515,
      cy: 0.535,
      rx: 0.085,
      ry: 0.05,
    },
    nose: {
      cx: 0.51,
      cy: 0.46,
      rx: 0.03,
      ry: 0.025,
    },
    sways: [
      {
        label: "Left pigtail",
        cx: 0.19,
        cy: 0.4,
        rx: 0.12,
        ry: 0.14,
        ax: 0.31,
        ay: 0.33,
      },
      {
        label: "Right pigtail",
        cx: 0.83,
        cy: 0.38,
        rx: 0.12,
        ry: 0.14,
        ax: 0.71,
        ay: 0.31,
      },
      {
        label: "Antenna",
        cx: 0.37,
        cy: 0.07,
        rx: 0.05,
        ry: 0.07,
        ax: 0.4,
        ay: 0.16,
      },
      {
        label: "Antenna",
        cx: 0.7,
        cy: 0.07,
        rx: 0.05,
        ry: 0.07,
        ax: 0.66,
        ay: 0.15,
      },
    ],
    energy: 1,
  },
  mossy: {
    head: {
      cx: 0.51,
      cy: 0.47,
      rx: 0.36,
      ry: 0.27,
    },
    eyes: [
      {
        cx: 0.33,
        cy: 0.43,
        rx: 0.075,
        ry: 0.075,
      },
      {
        cx: 0.69,
        cy: 0.43,
        rx: 0.075,
        ry: 0.075,
      },
    ],
    mouth: {
      cx: 0.51,
      cy: 0.62,
      rx: 0.2,
      ry: 0.05,
    },
    nose: {
      cx: 0.51,
      cy: 0.52,
      rx: 0.05,
      ry: 0.03,
    },
    sways: [
      {
        label: "Left frill",
        cx: 0.13,
        cy: 0.38,
        rx: 0.1,
        ry: 0.13,
        ax: 0.24,
        ay: 0.42,
      },
      {
        label: "Right frill",
        cx: 0.88,
        cy: 0.38,
        rx: 0.1,
        ry: 0.13,
        ax: 0.77,
        ay: 0.42,
      },
    ],
    energy: 1,
  },
  grumblor: {
    head: {
      cx: 0.51,
      cy: 0.5,
      rx: 0.27,
      ry: 0.27,
    },
    eyes: [
      {
        cx: 0.39,
        cy: 0.49,
        rx: 0.045,
        ry: 0.03,
      },
      {
        cx: 0.62,
        cy: 0.49,
        rx: 0.045,
        ry: 0.03,
      },
    ],
    mouth: {
      cx: 0.51,
      cy: 0.675,
      rx: 0.12,
      ry: 0.03,
    },
    nose: {
      cx: 0.51,
      cy: 0.57,
      rx: 0.06,
      ry: 0.05,
    },
    sways: [
      {
        label: "Left ear",
        cx: 0.2,
        cy: 0.5,
        rx: 0.05,
        ry: 0.08,
        ax: 0.27,
        ay: 0.5,
      },
      {
        label: "Right ear",
        cx: 0.82,
        cy: 0.5,
        rx: 0.05,
        ry: 0.08,
        ax: 0.76,
        ay: 0.5,
      },
    ],
    energy: 1,
  },
};
