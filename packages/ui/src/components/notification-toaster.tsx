"use client";

import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { Toaster as SonnerToaster, toast, type ExternalToast, type ToasterProps } from "sonner";

import { cn } from "../lib/utils";

const PASSIVE_NOTIFICATION_DURATION = 8_000;
const PERSISTENT_NOTIFICATION_DURATION = Number.POSITIVE_INFINITY;

type ActionNotificationOptions = Omit<ExternalToast, "action"> & {
  action: {
    label: ReactNode;
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
    actionButtonStyle?: CSSProperties;
  };
};

function withDefaultDuration(options: ExternalToast | undefined, duration: number): ExternalToast {
  return {
    ...options,
    duration: options?.duration ?? duration
  };
}

const notifications = {
  message(message: ReactNode, options?: ExternalToast) {
    return toast(message, withDefaultDuration(options, PASSIVE_NOTIFICATION_DURATION));
  },
  info(message: ReactNode, options?: ExternalToast) {
    return toast.info(message, withDefaultDuration(options, PASSIVE_NOTIFICATION_DURATION));
  },
  error(message: ReactNode, options?: ExternalToast) {
    return toast.error(message, withDefaultDuration(options, PASSIVE_NOTIFICATION_DURATION));
  },
  action(message: ReactNode, options: ActionNotificationOptions) {
    return toast(message, withDefaultDuration(options, PERSISTENT_NOTIFICATION_DURATION));
  },
  dismiss(id?: string | number) {
    return toast.dismiss(id);
  }
};

function NotificationToaster({
  className,
  closeButton = true,
  containerAriaLabel = "Notifications",
  duration = PASSIVE_NOTIFICATION_DURATION,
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
          bottom: "calc(5rem + env(safe-area-inset-bottom))",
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
      className={cn("nunc-notification-toaster", className)}
      closeButton={closeButton}
      containerAriaLabel={containerAriaLabel}
      duration={duration}
      mobileOffset={resolvedMobileOffset}
      offset={resolvedOffset}
      position={position}
      richColors={richColors}
      style={
        {
          "--normal-bg": "var(--nunc-surface-raised)",
          "--normal-border": "var(--nunc-border)",
          "--normal-text": "var(--nunc-text-primary)",
          "--error-bg": "var(--nunc-error-surface)",
          "--error-border": "var(--nunc-error-border)",
          "--error-text": "var(--nunc-error-text)",
          "--info-bg": "var(--nunc-info-surface)",
          "--info-border": "var(--nunc-info-border)",
          "--info-text": "var(--nunc-info-text)",
          "--warning-bg": "var(--nunc-warning-surface)",
          "--warning-border": "var(--nunc-warning-border)",
          "--warning-text": "var(--nunc-warning-text)",
          "--success-bg": "var(--nunc-success-surface)",
          "--success-border": "var(--nunc-success-border)",
          "--success-text": "var(--nunc-success-text)",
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

export { NotificationToaster, notifications };
export type { ActionNotificationOptions };
