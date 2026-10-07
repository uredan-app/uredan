"use client";

import { useEffect, type CSSProperties, type MouseEvent, type ReactNode } from "react";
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

// Caller IDs deduplicate active messages. Each new lifetime needs a distinct
// Sonner ID so a deferred dismissal cannot remove its replacement.
const activeNotificationIds = new Map<string | number, string>();
let notificationSequence = 0;

function publishNotification(
  publish: (message: ReactNode, options: ExternalToast) => string | number,
  kind: NotificationFeedbackKind,
  message: ReactNode,
  options?: ExternalToast
): string | number {
  const logicalId = options?.id;
  let presentationId: string | undefined;
  if (logicalId !== undefined) {
    presentationId = activeNotificationIds.get(logicalId);
    if (!presentationId) {
      presentationId = `uredan-notification-instance-${++notificationSequence}`;
      activeNotificationIds.set(logicalId, presentationId);
    }
  }
  const release = () => {
    if (logicalId !== undefined && activeNotificationIds.get(logicalId) === presentationId) {
      activeNotificationIds.delete(logicalId);
    }
  };
  const publishedId = publish(message, {
    ...withDefaultDuration(options, DEFAULT_NOTIFICATION_DURATION),
    ...(presentationId
      ? {
          id: presentationId,
          onDismiss: (notification) => {
            release();
            options?.onDismiss?.({ ...notification, id: logicalId! });
          },
          onAutoClose: (notification) => {
            release();
            options?.onAutoClose?.({ ...notification, id: logicalId! });
          }
        }
      : {})
  });
  const id = logicalId ?? publishedId;
  publishNotificationFeedback(kind, id);
  return id;
}

const notifications = {
  subscribe(listener: NotificationFeedbackListener) {
    notificationFeedbackListeners.add(listener);
    return () => {
      notificationFeedbackListeners.delete(listener);
    };
  },
  message(message: ReactNode, options?: ExternalToast) {
    return publishNotification(toast, "standard", message, options);
  },
  info(message: ReactNode, options?: ExternalToast) {
    return publishNotification(toast.info, "standard", message, options);
  },
  success(message: ReactNode, options?: ExternalToast) {
    return publishNotification(toast.success, "standard", message, options);
  },
  warning(message: ReactNode, options?: ExternalToast) {
    return publishNotification(toast.warning, "warning", message, options);
  },
  error(message: ReactNode, options?: ExternalToast) {
    return publishNotification(toast.error, "error", message, options);
  },
  action(message: ReactNode, options: ActionNotificationOptions) {
    return publishNotification(toast, "standard", message, options);
  },
  dismiss(id?: string | number) {
    if (id === undefined) {
      activeNotificationIds.clear();
      // Sonner's global dismissal only informs mounted subscribers. Mark each
      // stored message dismissed too, so a later toaster cannot replay it.
      for (const notification of toast.getToasts()) toast.dismiss(notification.id);
      return toast.dismiss();
    }
    const presentationId = activeNotificationIds.get(id);
    activeNotificationIds.delete(id);
    // Sonner broadcasts unknown IDs too, rerendering even an empty toaster.
    // Avoid reopening its subscription during an unrelated status publication.
    if (presentationId === undefined && !toast.getToasts().some((toast) => toast.id === id)) {
      return id;
    }
    return toast.dismiss(presentationId ?? id);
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
  useEffect(() => {
    // Selective hydration can publish a status before Sonner subscribes. Its
    // child effects have subscribed by this effect; restore only our active
    // messages without publishing a second feedback event.
    for (const notification of toast.getToasts()) {
      if (!("title" in notification)) continue;
      if (props.id ? notification.toasterId !== props.id : notification.toasterId) continue;
      toast(notification.title, notification);
    }
  }, [props.id]);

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
