import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fireEvent } from "storybook/test";

import { TaskListIcon } from "./task-list-icon";

const meta = {
  title: "Components/TaskListIcon",
  component: TaskListIcon,
  args: {
    className: "size-5"
  },
  tags: ["autodocs"]
} satisfies Meta<typeof TaskListIcon>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DefaultList: Story = {
  args: { icon: null },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector("[data-task-list-icon=default]")).toBeVisible();
  }
};

export const CustomList: Story = {
  args: { icon: "briefcase", colorToken: "blue" },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-task-list-icon="briefcase"][data-task-list-color="blue"]')
    ).toBeVisible();
  }
};

export const UploadedCustomIcon: Story = {
  args: {
    icon: "briefcase",
    colorToken: "blue",
    customIconUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nE8AAAAASUVORK5CYII="
  },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('[data-task-list-icon="custom"]')).toBeVisible();
  }
};

export const UploadedIconFailure: Story = {
  args: {
    icon: "leaf",
    colorToken: "green",
    customIconUrl:
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nE8AAAAASUVORK5CYII="
  },
  play: async ({ canvasElement }) => {
    const image = canvasElement.querySelector<HTMLImageElement>('[data-task-list-icon="custom"]')!;
    fireEvent.error(image);
    await expect(
      canvasElement.querySelector('[data-task-list-icon="leaf"][data-task-list-color="green"]')
    ).toBeVisible();
  }
};

export const Braindump: Story = {
  args: { variant: "braindump" }
};

export const NoList: Story = {
  args: { variant: "none" }
};
