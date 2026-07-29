export const colorModes = ["system", "light", "dark"] as const;

export type ColorMode = (typeof colorModes)[number];

export const visualThemes = ["neutral", "ocean", "violet", "aurora", "ember", "time"] as const;

export type VisualTheme = (typeof visualThemes)[number];

export type AppearancePreferences = {
  colorMode: ColorMode;
  visualTheme: VisualTheme;
};

export const defaultAppearancePreferences = {
  colorMode: "system",
  visualTheme: "neutral"
} as const satisfies AppearancePreferences;

function includes<const Values extends readonly string[]>(
  values: Values,
  candidate: unknown
): candidate is Values[number] {
  return typeof candidate === "string" && (values as readonly string[]).includes(candidate);
}

export function normalizeAppearancePreferences(input: unknown): AppearancePreferences {
  if (typeof input !== "object" || input === null) {
    return { ...defaultAppearancePreferences };
  }

  const candidate = input as Partial<Record<keyof AppearancePreferences, unknown>>;

  return {
    colorMode: includes(colorModes, candidate.colorMode)
      ? candidate.colorMode
      : defaultAppearancePreferences.colorMode,
    visualTheme: includes(visualThemes, candidate.visualTheme)
      ? candidate.visualTheme
      : defaultAppearancePreferences.visualTheme
  };
}

export function resolveColorMode(
  colorMode: ColorMode,
  systemPrefersDark: boolean
): Exclude<ColorMode, "system"> {
  if (colorMode === "system") {
    return systemPrefersDark ? "dark" : "light";
  }

  return colorMode;
}
