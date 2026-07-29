"use client";

import { NotificationToaster } from "@uredan/ui";
import type { ComponentProps } from "react";

import { useThemeRuntime } from "./theme-runtime";

export function AppNotificationToaster(props: ComponentProps<typeof NotificationToaster>) {
  const { appearance } = useThemeRuntime();

  return <NotificationToaster {...props} theme={appearance.colorMode} />;
}
