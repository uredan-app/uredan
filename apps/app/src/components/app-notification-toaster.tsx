"use client";

import { NotificationToaster, notifications } from "@uredan/ui";
import { type ComponentProps, useEffect } from "react";

import { playNotificationSound, prepareNotificationSound } from "@/lib/notification-sounds";

import { useThemeRuntime } from "./theme-runtime";

type AppNotificationToasterProps = ComponentProps<typeof NotificationToaster> & {
  audible?: boolean;
};

export function AppNotificationToaster({ audible = false, ...props }: AppNotificationToasterProps) {
  const { appearance } = useThemeRuntime();

  useEffect(() => {
    if (!audible) return;

    const prepare = () => prepareNotificationSound();
    const unsubscribe = notifications.subscribe(({ id, kind }) => {
      playNotificationSound(kind, { id });
    });
    window.addEventListener("pointerdown", prepare, true);
    window.addEventListener("keydown", prepare, true);
    return () => {
      unsubscribe();
      window.removeEventListener("pointerdown", prepare, true);
      window.removeEventListener("keydown", prepare, true);
    };
  }, [audible]);

  return <NotificationToaster {...props} theme={appearance.colorMode} />;
}
