// The app's only color definitions, mirroring the web app's light and dark
// themes. Components read them through useTheme(); nothing else hardcodes a
// color.
export const palettes = {
  light: {
    background: "#ffffff",
    foreground: "#0b0b0f",
    card: "#f6f6f8",
    muted: "#f1f1f4",
    mutedForeground: "#62626f",
    border: "#e4e4ea",
    primary: "#5b3df5",
    primaryForeground: "#ffffff",
    userBubble: "#5b3df5",
    userBubbleForeground: "#ffffff",
    destructive: "#d92d20",
  },
  dark: {
    background: "#0b0b0f",
    foreground: "#f4f4f6",
    card: "#16161c",
    muted: "#1d1d25",
    mutedForeground: "#a0a0ad",
    border: "#2a2a35",
    primary: "#8b73ff",
    primaryForeground: "#0b0b0f",
    userBubble: "#8b73ff",
    userBubbleForeground: "#0b0b0f",
    destructive: "#f97066",
  },
} as const;

export type Palette = (typeof palettes)[keyof typeof palettes];

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { md: 10, lg: 16 } as const;

// Apple HIG and Material both ask for at least 44pt touch targets.
export const MIN_TOUCH = 44;
