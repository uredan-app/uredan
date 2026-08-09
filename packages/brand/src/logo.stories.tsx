import type { Meta, StoryObj } from "@storybook/react-vite";

import { Logo } from "./logo";
import { logoPhases } from "./phase";
import { themeLogoAppearances } from "./theme-identity";

const meta = {
  title: "Brand/Logo",
  component: Logo,
  parameters: {
    layout: "centered"
  },
  args: {
    appearance: "day",
    size: 64,
    title: "Uredan",
    variant: "mark"
  },
  argTypes: {
    appearance: {
      control: "select",
      options: [
        "auto",
        "dawn",
        "day",
        "sunset",
        "night",
        ...themeLogoAppearances,
        "mono-black",
        "mono-white"
      ]
    },
    variant: {
      control: "inline-radio",
      options: ["mark", "lockup"]
    }
  }
} satisfies Meta<typeof Logo>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

export const PhaseGallery: Story = {
  render: () => (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(4, minmax(112px, 1fr))",
        gap: 24,
        fontFamily: "Figtree, sans-serif",
        textAlign: "center"
      }}
    >
      {logoPhases.map((phase) => (
        <figure key={phase} style={{ margin: 0 }}>
          <Logo appearance={phase} size={72} title={`Uredan ${phase}`} />
          <figcaption style={{ marginTop: 8, textTransform: "capitalize" }}>{phase}</figcaption>
        </figure>
      ))}
    </div>
  )
};

export const ThemeGallery: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 24 }}>
      {themeLogoAppearances.map((appearance) => (
        <figure key={appearance} style={{ margin: 0, textAlign: "center" }}>
          <Logo appearance={appearance} size={72} title={`Uredan ${appearance}`} />
          <figcaption style={{ marginTop: 8, textTransform: "capitalize" }}>
            {appearance}
          </figcaption>
        </figure>
      ))}
    </div>
  )
};

export const Lockup: Story = {
  args: {
    appearance: "sunset",
    size: 64,
    variant: "lockup"
  }
};

export const Monochrome: Story = {
  render: () => (
    <div style={{ display: "flex", gap: 24 }}>
      <div style={{ background: "#ffffff", padding: 24 }}>
        <Logo appearance="mono-black" size={64} title="Uredan" />
      </div>
      <div style={{ background: "#0c0a09", padding: 24 }}>
        <Logo appearance="mono-white" size={64} title="Uredan" />
      </div>
    </div>
  )
};

export const MultipleInstances: Story = {
  render: () => (
    <div>
      <div hidden>
        <Logo appearance="day" size={30} title="Hidden Uredan" />
      </div>
      <Logo appearance="day" size={30} title="Visible Uredan" />
    </div>
  )
};

export const AutomaticZagrebDawn: Story = {
  args: {
    appearance: "auto",
    at: new Date("2026-07-27T03:00:00.000Z"),
    timeZone: "Europe/Zagreb"
  }
};
