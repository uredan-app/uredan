import type { Meta, StoryObj } from "@storybook/react-vite";

import { Logo } from "./logo";
import { visualThemes, type ColorMode, type VisualTheme } from "./theme";

const themeLabels = {
  neutral: "Neutral",
  ocean: "Ocean",
  violet: "Violet",
  aurora: "Aurora",
  ember: "Ember",
  time: "Time of day"
} as const satisfies Record<VisualTheme, string>;

const modes = ["light", "dark"] as const satisfies readonly ColorMode[];

const meta = {
  title: "Brand/Appearance themes",
  parameters: {
    layout: "fullscreen"
  }
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const ThemeGallery: Story = {
  render: () => (
    <div
      style={{
        background: "var(--nunc-surface-subtle)",
        boxSizing: "border-box",
        color: "var(--nunc-text-primary)",
        minHeight: "100vh",
        padding: 32,
        width: "100%"
      }}
    >
      <div
        style={{
          display: "grid",
          gap: 20,
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 19rem), 1fr))",
          margin: "0 auto",
          maxWidth: 1280
        }}
      >
        {modes.flatMap((colorMode) =>
          visualThemes.map((visualTheme) => (
            <article
              aria-label={`${themeLabels[visualTheme]} theme in ${colorMode} mode`}
              data-color-mode={colorMode}
              data-logo-phase="sunset"
              data-nunc-theme-scope
              data-visual-theme={visualTheme}
              key={`${colorMode}-${visualTheme}`}
              style={{
                border: "1px solid var(--nunc-border)",
                borderRadius: "var(--nunc-radius-lg)",
                boxSizing: "border-box",
                minHeight: 230,
                overflow: "hidden",
                padding: 20
              }}
            >
              <div
                style={{
                  alignItems: "center",
                  display: "flex",
                  justifyContent: "space-between"
                }}
              >
                <Logo
                  appearance={visualTheme === "time" ? "sunset" : "day"}
                  size={28}
                  title="Nunc"
                  variant="lockup"
                />
                <span
                  style={{
                    color: "var(--nunc-app-text-secondary)",
                    fontSize: 12,
                    textTransform: "capitalize"
                  }}
                >
                  {colorMode}
                </span>
              </div>

              <section
                style={{
                  background: "var(--nunc-surface-raised)",
                  border: "1px solid var(--nunc-border)",
                  borderRadius: "var(--nunc-radius-md)",
                  marginTop: 64,
                  padding: 16
                }}
              >
                <h2 style={{ fontSize: 16, margin: 0 }}>{themeLabels[visualTheme]}</h2>
                <p
                  style={{
                    color: "var(--nunc-app-text-secondary)",
                    fontSize: 13,
                    lineHeight: 1.5,
                    margin: "6px 0 0"
                  }}
                >
                  Calm ambient color behind a neutral, readable planner surface.
                </p>
              </section>
            </article>
          ))
        )}
      </div>
    </div>
  )
};
