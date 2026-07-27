export const brandTokens = {
  color: {
    canvas: "#ffffff",
    surfaceSubtle: "#fafaf9",
    surfaceMuted: "#f5f5f4",
    border: "#e7e5e4",
    textSecondary: "#78716c",
    textPrimary: "#1c1917",
    textStrong: "#0c0a09",
    focus: "#1c1917",
    destructive: "#dc2626",
    warning: "#d97706",
    success: "#15803d"
  },
  gradient: {
    dawn: [
      { offset: 0, color: "#4338ca" },
      { offset: 0.52, color: "#ec4899" },
      { offset: 1, color: "#fb923c" }
    ],
    day: [
      { offset: 0, color: "#0ea5e9" },
      { offset: 0.55, color: "#22d3ee" },
      { offset: 1, color: "#fde68a" }
    ],
    sunset: [
      { offset: 0, color: "#7c3aed" },
      { offset: 0.38, color: "#db2777" },
      { offset: 0.72, color: "#f97316" },
      { offset: 1, color: "#fbbf24" }
    ],
    night: [
      { offset: 0, color: "#0c0a09" },
      { offset: 0.56, color: "#312e81" },
      { offset: 1, color: "#6d28d9" }
    ]
  },
  type: {
    family:
      'Figtree, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    weightRegular: 400,
    weightMedium: 500,
    weightSemibold: 600
  },
  space: {
    1: "0.25rem",
    2: "0.5rem",
    3: "0.75rem",
    4: "1rem",
    6: "1.5rem",
    8: "2rem",
    12: "3rem",
    16: "4rem"
  },
  radius: {
    sm: "0.375rem",
    md: "0.625rem",
    lg: "0.875rem",
    full: "9999px"
  },
  motion: {
    fast: "120ms",
    phase: "180ms",
    overlay: "200ms",
    easeOut: "cubic-bezier(0.16, 1, 0.3, 1)"
  },
  size: {
    touchTarget: "2.75rem",
    dayColumnMin: "18rem",
    dayColumnMax: "20rem",
    braindump: "20rem"
  },
  shadow: {
    overlay: "0 12px 32px rgb(28 25 23 / 0.10), 0 2px 8px rgb(28 25 23 / 0.08)"
  }
} as const;

export type BrandTokens = typeof brandTokens;
