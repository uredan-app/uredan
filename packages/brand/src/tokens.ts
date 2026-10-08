export const brandTokens = {
  color: {
    light: {
      canvas: "#ffffff",
      surfaceSubtle: "#fafaf9",
      surfaceMuted: "#f5f5f4",
      surfaceRaised: "#ffffff",
      border: "#e7e5e4",
      borderStrong: "#a8a29e",
      input: "#d6d3d1",
      textSecondary: "#78716c",
      appTextSecondary: "#57534e",
      textPrimary: "#1c1917",
      textStrong: "#0c0a09",
      onStrong: "#fafaf9",
      focus: "#1c1917",
      selectionSurface: "#e7e5e4",
      selectionBorder: "#57534e",
      overlay: "rgb(12 10 9 / 0.45)",
      destructive: "#b91c1c",
      onDestructive: "#ffffff",
      errorText: "#b91c1c",
      errorSurface: "#fef2f2",
      errorBorder: "#fecaca",
      warning: "#d97706",
      warningText: "#92400e",
      warningSurface: "#fffbeb",
      warningBorder: "#fde68a",
      success: "#15803d",
      successText: "#166534",
      successSurface: "#f0fdf4",
      successBorder: "#bbf7d0",
      info: "#0284c7",
      infoText: "#0369a1",
      infoSurface: "#f0f9ff",
      infoBorder: "#bae6fd"
    },
    dark: {
      canvas: "#1c1917",
      surfaceSubtle: "#292524",
      surfaceMuted: "#44403c",
      surfaceRaised: "#292524",
      border: "rgb(255 255 255 / 0.12)",
      borderStrong: "#78716c",
      input: "rgb(255 255 255 / 0.16)",
      textSecondary: "#a8a29e",
      appTextSecondary: "#a8a29e",
      textPrimary: "#f5f5f4",
      textStrong: "#fafaf9",
      onStrong: "#1c1917",
      focus: "#e7e5e4",
      selectionSurface: "#57534e",
      selectionBorder: "#d6d3d1",
      overlay: "rgb(0 0 0 / 0.62)",
      destructive: "#dc2626",
      onDestructive: "#ffffff",
      errorText: "#fecaca",
      errorSurface: "rgb(127 29 29 / 0.28)",
      errorBorder: "#7f1d1d",
      warning: "#f59e0b",
      warningText: "#fde68a",
      warningSurface: "rgb(120 53 15 / 0.3)",
      warningBorder: "#92400e",
      success: "#4ade80",
      successText: "#bbf7d0",
      successSurface: "rgb(20 83 45 / 0.3)",
      successBorder: "#166534",
      info: "#38bdf8",
      infoText: "#bae6fd",
      infoSurface: "rgb(12 74 110 / 0.32)",
      infoBorder: "#075985"
    }
  },
  label: {
    stone: "#78716c",
    blue: "#2563eb",
    teal: "#0d9488",
    green: "#16a34a",
    amber: "#d97706",
    orange: "#ea580c",
    rose: "#e11d48",
    violet: "#7c3aed"
  },
  selection: {
    neutral: {
      light: { surface: "#e7e5e4", border: "#57534e" },
      dark: { surface: "#57534e", border: "#d6d3d1" }
    },
    ocean: {
      light: { surface: "#bae6fd", border: "#0369a1" },
      dark: { surface: "#075985", border: "#7dd3fc" }
    },
    violet: {
      light: { surface: "#ddd6fe", border: "#6d28d9" },
      dark: { surface: "#5b21b6", border: "#c4b5fd" }
    },
    aurora: {
      light: { surface: "#ccfbf1", border: "#0f766e" },
      dark: { surface: "#115e59", border: "#5eead4" }
    },
    ember: {
      light: { surface: "#ffedd5", border: "#c2410c" },
      dark: { surface: "#9a3412", border: "#fdba74" }
    },
    time: {
      dawn: {
        light: { surface: "#ede9fe", border: "#6d28d9" },
        dark: { surface: "#5b21b6", border: "#f9a8d4" }
      },
      day: {
        light: { surface: "#bae6fd", border: "#0369a1" },
        dark: { surface: "#075985", border: "#7dd3fc" }
      },
      sunset: {
        light: { surface: "#ffedd5", border: "#c2410c" },
        dark: { surface: "#9a3412", border: "#f9a8d4" }
      },
      night: {
        light: { surface: "#e0e7ff", border: "#4338ca" },
        dark: { surface: "#312e81", border: "#a5b4fc" }
      }
    }
  },
  ambient: {
    neutral: {
      light: "none",
      dark: "none"
    },
    ocean: {
      light:
        "radial-gradient(circle at 8% 0%, rgb(186 230 253 / 0.34), transparent 52%), radial-gradient(circle at 94% 10%, rgb(147 197 253 / 0.22), transparent 48%)",
      dark: "radial-gradient(circle at 8% 0%, rgb(14 116 144 / 0.2), transparent 54%), radial-gradient(circle at 94% 10%, rgb(30 64 175 / 0.17), transparent 50%)"
    },
    violet: {
      light:
        "radial-gradient(circle at 10% 0%, rgb(221 214 254 / 0.34), transparent 52%), radial-gradient(circle at 92% 12%, rgb(196 181 253 / 0.2), transparent 48%)",
      dark: "radial-gradient(circle at 10% 0%, rgb(109 40 217 / 0.2), transparent 54%), radial-gradient(circle at 92% 12%, rgb(76 29 149 / 0.18), transparent 50%)"
    },
    aurora: {
      light:
        "radial-gradient(circle at 6% 0%, rgb(165 243 252 / 0.28), transparent 48%), radial-gradient(circle at 52% -8%, rgb(191 219 254 / 0.24), transparent 50%), radial-gradient(circle at 96% 8%, rgb(221 214 254 / 0.24), transparent 48%)",
      dark: "radial-gradient(circle at 6% 0%, rgb(15 118 110 / 0.18), transparent 50%), radial-gradient(circle at 52% -8%, rgb(30 64 175 / 0.17), transparent 52%), radial-gradient(circle at 96% 8%, rgb(91 33 182 / 0.18), transparent 50%)"
    },
    ember: {
      light:
        "radial-gradient(circle at 7% 0%, rgb(254 205 211 / 0.28), transparent 48%), radial-gradient(circle at 54% -8%, rgb(254 215 170 / 0.25), transparent 50%), radial-gradient(circle at 96% 10%, rgb(253 230 138 / 0.22), transparent 48%)",
      dark: "radial-gradient(circle at 7% 0%, rgb(159 18 57 / 0.17), transparent 50%), radial-gradient(circle at 54% -8%, rgb(154 52 18 / 0.17), transparent 52%), radial-gradient(circle at 96% 10%, rgb(133 77 14 / 0.15), transparent 50%)"
    },
    time: {
      dawn: {
        light:
          "radial-gradient(circle at 8% 0%, rgb(199 210 254 / 0.28), transparent 48%), radial-gradient(circle at 52% -8%, rgb(251 207 232 / 0.24), transparent 50%), radial-gradient(circle at 96% 10%, rgb(254 215 170 / 0.22), transparent 48%)",
        dark: "radial-gradient(circle at 8% 0%, rgb(67 56 202 / 0.18), transparent 50%), radial-gradient(circle at 52% -8%, rgb(157 23 77 / 0.16), transparent 52%), radial-gradient(circle at 96% 10%, rgb(154 52 18 / 0.14), transparent 50%)"
      },
      day: {
        light:
          "radial-gradient(circle at 8% 0%, rgb(186 230 253 / 0.3), transparent 48%), radial-gradient(circle at 52% -8%, rgb(165 243 252 / 0.24), transparent 50%), radial-gradient(circle at 96% 10%, rgb(254 240 138 / 0.2), transparent 48%)",
        dark: "radial-gradient(circle at 8% 0%, rgb(3 105 161 / 0.18), transparent 50%), radial-gradient(circle at 52% -8%, rgb(14 116 144 / 0.16), transparent 52%), radial-gradient(circle at 96% 10%, rgb(113 63 18 / 0.12), transparent 50%)"
      },
      sunset: {
        light:
          "radial-gradient(circle at 8% 0%, rgb(221 214 254 / 0.28), transparent 48%), radial-gradient(circle at 52% -8%, rgb(251 207 232 / 0.23), transparent 50%), radial-gradient(circle at 96% 10%, rgb(254 215 170 / 0.22), transparent 48%)",
        dark: "radial-gradient(circle at 8% 0%, rgb(91 33 182 / 0.18), transparent 50%), radial-gradient(circle at 52% -8%, rgb(157 23 77 / 0.16), transparent 52%), radial-gradient(circle at 96% 10%, rgb(154 52 18 / 0.14), transparent 50%)"
      },
      night: {
        light:
          "radial-gradient(circle at 8% 0%, rgb(199 210 254 / 0.24), transparent 50%), radial-gradient(circle at 94% 8%, rgb(221 214 254 / 0.22), transparent 50%)",
        dark: "radial-gradient(circle at 8% 0%, rgb(49 46 129 / 0.22), transparent 52%), radial-gradient(circle at 94% 8%, rgb(91 33 182 / 0.18), transparent 52%)"
      }
    }
  },
  gradient: {
    dawn: [
      { offset: 0, color: "#4338ca" },
      { offset: 0.52, color: "#ec4899" },
      { offset: 1, color: "#fb923c" }
    ],
    day: [
      { offset: 0, color: "#0284c7" },
      { offset: 0.55, color: "#38bdf8" },
      { offset: 1, color: "#bae6fd" }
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
  themeGradient: {
    ocean: [
      { offset: 0, color: "#0369a1" },
      { offset: 0.34, color: "#0284c7" },
      { offset: 0.68, color: "#38bdf8" },
      { offset: 1, color: "#bae6fd" }
    ],
    violet: [
      { offset: 0, color: "#4c1d95" },
      { offset: 0.34, color: "#6d28d9" },
      { offset: 0.68, color: "#8b5cf6" },
      { offset: 1, color: "#ddd6fe" }
    ],
    aurora: [
      { offset: 0, color: "#0f766e" },
      { offset: 0.34, color: "#0891b2" },
      { offset: 0.68, color: "#2563eb" },
      { offset: 1, color: "#7c3aed" }
    ],
    ember: [
      { offset: 0, color: "#be123c" },
      { offset: 0.34, color: "#e11d48" },
      { offset: 0.68, color: "#f97316" },
      { offset: 1, color: "#fbbf24" }
    ]
  },
  type: {
    family:
      '"Figtree Variable", Figtree, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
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
    light: {
      overlay: "0 12px 32px rgb(28 25 23 / 0.10), 0 2px 8px rgb(28 25 23 / 0.08)"
    },
    dark: {
      overlay: "0 18px 42px rgb(0 0 0 / 0.38), 0 3px 10px rgb(0 0 0 / 0.28)"
    }
  }
} as const;

export type BrandTokens = typeof brandTokens;
