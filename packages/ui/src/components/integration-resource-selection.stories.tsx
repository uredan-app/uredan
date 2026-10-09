import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";

import {
  IntegrationResourceSelection,
  type IntegrationResourceSelectionProps
} from "./integration-resource-selection";

function Controlled(props: IntegrationResourceSelectionProps) {
  const [choices, setChoices] = useState(props.choices);
  const [search, setSearch] = useState(props.search);
  return (
    <IntegrationResourceSelection
      {...props}
      choices={choices}
      search={search}
      onSearchChange={setSearch}
      onSelectionChange={(id, selected) => {
        props.onSelectionChange(id, selected);
        setChoices((previous) =>
          previous.map((choice) => (choice.id === id ? { ...choice, selected } : choice))
        );
      }}
    />
  );
}

const meta = {
  title: "Integrations/Resource selection",
  component: IntegrationResourceSelection,
  render: Controlled,
  decorators: [
    (Story) => (
      <div className="w-full max-w-lg rounded-xl border bg-card p-5 text-card-foreground">
        <Story />
      </div>
    )
  ],
  args: {
    label: "Teams",
    description: "Choose the teams whose work appears in Uredan.",
    choices: [
      { id: "one", label: "Engineering", description: "ENG", selected: true },
      { id: "two", label: "Product", description: "PROD", selected: false },
      { id: "lost", label: "Previously selected team", selected: true, unavailable: true }
    ],
    search: "",
    onSearchChange: fn(),
    onSearch: fn(),
    onSelectionChange: fn()
  }
} satisfies Meta<typeof IntegrationResourceSelection>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Choices: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("checkbox", { name: "Product" }));
    await expect(args.onSelectionChange).toHaveBeenCalledWith("two", true);
    const unavailable = canvas.getByRole("checkbox", { name: "Previously selected team" });
    await expect(unavailable).toBeChecked();
    await userEvent.click(unavailable);
    await expect(args.onSelectionChange).toHaveBeenCalledWith("lost", false);
    const search = canvas.getByRole("textbox", { name: "Search teams" });
    await userEvent.click(search);
    await userEvent.type(search, "Engineering{Enter}");
    await expect(args.onSearch).toHaveBeenCalled();
    await expect(search).toHaveFocus();
  }
};
export const Loading: Story = { args: { loading: true } };
export const Empty: Story = { args: { choices: [] } };
export const Error: Story = {
  args: { error: "Choices could not be loaded. Your selection has been preserved." }
};
export const Disabled: Story = { args: { disabled: true } };
export const SearchLimit: Story = { args: { hasMore: true } };
export const LongNamesMobile: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
  args: {
    choices: [
      {
        id: "long",
        label: "A team with a long name that wraps across several lines in the resource selection",
        selected: false
      }
    ]
  },
  play: async ({ canvasElement }) => {
    const checkbox = within(canvasElement).getByRole("checkbox");
    await expect(checkbox.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(
      within(canvasElement).getByRole("textbox").getBoundingClientRect().height
    ).toBeGreaterThanOrEqual(44);
    await expect(canvasElement.scrollWidth).toBeLessThanOrEqual(canvasElement.clientWidth);
  }
};
export const KeyboardFocus: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("textbox"));
    await userEvent.tab();
    await expect(canvas.getByRole("button", { name: "Search" })).toHaveFocus();
    await userEvent.tab();
    const first = canvas.getByRole("checkbox", { name: "Engineering" });
    await expect(first).toHaveFocus();
    await userEvent.keyboard(" ");
    await expect(args.onSelectionChange).toHaveBeenCalledWith("one", false);
    await expect(first).toHaveFocus();
  }
};
