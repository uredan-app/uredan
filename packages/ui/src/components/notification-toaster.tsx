"use client";

import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Toaster as SonnerToaster, toast, type ExternalToast, type ToasterProps } from "sonner";

import { cn } from "../lib/utils";

const DEFAULT_NOTIFICATION_DURATION = 5_000;

type ActionNotificationOptions = Omit<ExternalToast, "action"> & {
  action: {
    label: ReactNode;
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
    actionButtonStyle?: CSSProperties;
  };
};

type NotificationFeedbackKind = "standard" | "warning" | "error";
type NotificationFeedbackEvent = {
  id: string | number;
  kind: NotificationFeedbackKind;
};
type NotificationFeedbackListener = (event: NotificationFeedbackEvent) => void;

const notificationFeedbackListeners = new Set<NotificationFeedbackListener>();

function publishNotificationFeedback(kind: NotificationFeedbackKind, id: string | number): void {
  for (const listener of notificationFeedbackListeners) {
    try {
      listener({ id, kind });
    } catch {
      // Presentation feedback must never prevent a notification from publishing.
    }
  }
}

function withDefaultDuration(options: ExternalToast | undefined, duration: number): ExternalToast {
  return {
    ...options,
    duration: options?.duration ?? duration
  };
}

const notifications = {
  subscribe(listener: NotificationFeedbackListener) {
    notificationFeedbackListeners.add(listener);
    return () => {
      notificationFeedbackListeners.delete(listener);
    };
  },
  message(message: ReactNode, options?: ExternalToast) {
    const id = toast(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("standard", id);
    return id;
  },
  info(message: ReactNode, options?: ExternalToast) {
    const id = toast.info(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("standard", id);
    return id;
  },
  success(message: ReactNode, options?: ExternalToast) {
    const id = toast.success(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("standard", id);
    return id;
  },
  warning(message: ReactNode, options?: ExternalToast) {
    const id = toast.warning(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("warning", id);
    return id;
  },
  error(message: ReactNode, options?: ExternalToast) {
    const id = toast.error(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("error", id);
    return id;
  },
  action(message: ReactNode, options: ActionNotificationOptions) {
    const id = toast(message, withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION));
    publishNotificationFeedback("standard", id);
    return id;
  },
  dismiss(id?: string | number) {
    return toast.dismiss(id);
  }
};

function NotificationToaster({
  className,
  closeButton = true,
  containerAriaLabel = "Notifications",
  duration = DEFAULT_NOTIFICATION_DURATION,
  mobileOffset,
  offset,
  position = "bottom-right",
  richColors = true,
  style,
  swipeDirections,
  toastOptions,
  visibleToasts = 3,
  ...props
}: ToasterProps) {
  const isTopPosition = position.startsWith("top");
  const resolvedMobileOffset =
    mobileOffset ??
    (isTopPosition
      ? {
          top: "calc(4.5rem + env(safe-area-inset-top))",
          right: "max(1rem, env(safe-area-inset-left), env(safe-area-inset-right))",
          left: "max(1rem, env(safe-area-inset-left), env(safe-area-inset-right))"
        }
      : {
          bottom:
            "var(--uredan-mobile-navigation-clearance, calc(5rem + env(safe-area-inset-bottom)))",
          right: "max(1rem, env(safe-area-inset-left), env(safe-area-inset-right))",
          left: "max(1rem, env(safe-area-inset-left), env(safe-area-inset-right))"
        });
  const resolvedOffset =
    offset ??
    (isTopPosition
      ? {
          top: "calc(4.5rem + env(safe-area-inset-top))",
          right: "max(1rem, env(safe-area-inset-right))"
        }
      : {
          bottom: "max(1rem, env(safe-area-inset-bottom))",
          right: "max(1rem, env(safe-area-inset-right))"
        });
  const resolvedSwipeDirections: NonNullable<ToasterProps["swipeDirections"]> = swipeDirections ?? [
    isTopPosition ? "top" : "bottom"
  ];

  return (
    <SonnerToaster
      {...props}
      className={cn("uredan-notification-toaster", className)}
      closeButton={closeButton}
      containerAriaLabel={containerAriaLabel}
      duration={duration}
      mobileOffset={resolvedMobileOffset}
      offset={resolvedOffset}
      position={position}
      richColors={richColors}
      style={
        {
          "--normal-bg": "var(--uredan-surface-raised)",
          "--normal-border": "var(--uredan-border)",
          "--normal-text": "var(--uredan-text-primary)",
          "--error-bg":
            "color-mix(in srgb, var(--uredan-error-border) 52%, var(--uredan-surface-raised))",
          "--error-border": "var(--uredan-error-border)",
          "--error-text": "var(--uredan-error-text)",
          "--info-bg":
            "color-mix(in srgb, var(--uredan-info-border) 52%, var(--uredan-surface-raised))",
          "--info-border": "var(--uredan-info-border)",
          "--info-text": "var(--uredan-info-text)",
          "--warning-bg":
            "color-mix(in srgb, var(--uredan-warning-border) 52%, var(--uredan-surface-raised))",
          "--warning-border": "var(--uredan-warning-border)",
          "--warning-text": "var(--uredan-warning-text)",
          "--success-bg":
            "color-mix(in srgb, var(--uredan-success-border) 52%, var(--uredan-surface-raised))",
          "--success-border": "var(--uredan-success-border)",
          "--success-text": "var(--uredan-success-text)",
          "--border-radius": "var(--radius)",
          fontFamily: '"Figtree Variable", "Figtree", ui-sans-serif, system-ui, sans-serif',
          ...style
        } as CSSProperties
      }
      swipeDirections={resolvedSwipeDirections}
      toastOptions={{
        ...toastOptions,
        closeButtonAriaLabel: toastOptions?.closeButtonAriaLabel ?? "Dismiss notification",
        classNames: toastOptions?.classNames
      }}
      visibleToasts={visibleToasts}
    />
  );
}

export { DEFAULT_NOTIFICATION_DURATION, NotificationToaster, notifications };
export type { ActionNotificationOptions };
