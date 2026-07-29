import type { Preview } from "@storybook/react-vite";
import {
  colorModes,
  resolveColorMode,
  visualThemes,
  type ColorMode,
  type LogoPhase,
  type VisualTheme
} from "@uredan/brand";
import "@uredan/brand/tokens.css";
import "@uredan/ui/styles.css";
import "@fontsource-variable/figtree";
import { createElement } from "react";

const themeLabels = {
  neutral: "Neutral",
  ocean: "Ocean",
  violet: "Violet",
  aurora: "Aurora",
  ember: "Ember",
  time: "Time of day"
} as const satisfies Record<VisualTheme, string>;

const preview: Preview = {
  globalTypes: {
    colorMode: {
      description: "Resolved appearance used by the story canvas",
      toolbar: {
        icon: "contrast",
        items: colorModes.map((value) => ({
          value,
          title: value === "system" ? "System (deterministic light)" : value
        }))
      }
    },
    visualTheme: {
      description: "Ambient Uredan theme used by the story canvas",
      toolbar: {
        icon: "paintbrush",
        items: visualThemes.map((value) => ({
          value,
          title: themeLabels[value]
        }))
      }
    },
    logoPhase: {
      description: "Deterministic phase used by the Time of day theme",
      toolbar: {
        icon: "time",
        items: ["dawn", "day", "sunset", "night"]
      }
    }
  },
  initialGlobals: {
    colorMode: "light",
    visualTheme: "neutral",
    logoPhase: "day"
  },
  decorators: [
    (Story, context) => {
      const colorMode = context.globals.colorMode as ColorMode;
      const visualTheme = context.globals.visualTheme as VisualTheme;
      const logoPhase = context.globals.logoPhase as LogoPhase;
      const resolvedColorMode = resolveColorMode(colorMode, false);

      if (typeof document !== "undefined") {
        const root = document.documentElement;
        const body = document.body;
        root.dataset.colorMode = resolvedColorMode;
        root.dataset.visualTheme = visualTheme;
        root.dataset.logoPhase = logoPhase;
        root.classList.toggle("dark", resolvedColorMode === "dark");

        body.dataset.colorMode = resolvedColorMode;
        body.dataset.logoPhase = logoPhase;
        body.dataset.uredanThemeScope = "";
        body.dataset.visualTheme = visualTheme;
      }

      return createElement(Story);
    }
  ],
  parameters: {
    a11y: {
      test: "error"
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i
      }
    },
    layout: "centered"
  }
};

export default preview;
