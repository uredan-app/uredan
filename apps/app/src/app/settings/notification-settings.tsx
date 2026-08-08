"use client";

import { Button, InlineError } from "@uredan/ui";
import { BellIcon, BellOffIcon, LoaderCircleIcon } from "lucide-react";
import { useEffect, useState } from "react";

type PushStatus = {
  available: boolean;
  deliveryMode?: "manual_preview" | "scheduled";
  subscribed: boolean;
  subscriptionCount: number;
  vapidPublicKey?: string;
  removed?: boolean;
};

type ViewState =
  | "loading"
  | "unavailable"
  | "deployment_paused"
  | "unsupported"
  | "worker_unavailable"
  | "denied"
  | "not_enabled"
  | "enabled";

export function notificationDescription(input: {
  cleanupPending: boolean;
  status: PushStatus | null;
  viewState: ViewState;
}): string {
  const { cleanupPending, status, viewState } = input;
  if (cleanupPending) {
    return "Disabled in this browser. Removing the saved server subscription still needs a retry.";
  }
  if (viewState === "loading") return "Checking browser notification support…";
  if (viewState === "unavailable") {
    return "Background notifications are not configured on this deployment.";
  }
  if (viewState === "deployment_paused") {
    return "Background notifications are paused on this deployment. You can remove this browser's existing subscription.";
  }
  if (viewState === "unsupported") {
    return "Push notifications are unsupported in this browser or browsing context.";
  }
  if (viewState === "worker_unavailable") {
    return "The notification worker is unavailable. Reload after the app finishes updating and try again.";
  }
  if (viewState === "denied") {
    return "Permission is denied. Use this browser's site settings if you want to allow notifications.";
  }
  if (viewState === "enabled") {
    return status?.deliveryMode === "manual_preview"
      ? "Enabled on this Preview browser. Delivery runs only when the authorized Preview reminder check is invoked."
      : "Enabled on this browser. The browser or operating system can still delay or suppress delivery.";
  }
  if (status?.deliveryMode === "manual_preview") {
    return "Preview testing is available. Delivery runs only when the authorized Preview reminder check is invoked.";
  }
  return status && status.subscriptionCount > 0
    ? "Not enabled on this browser. Another browser is subscribed to this account."
    : "Not enabled. Permission is requested only after you choose Enable notifications.";
}

function applicationServerKey(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const bytes = atob(`${value}${padding}`.replace(/-/g, "+").replace(/_/g, "/"));
  const result = new Uint8Array(new ArrayBuffer(bytes.length));
  for (let index = 0; index < bytes.length; index += 1) {
    result[index] = bytes.charCodeAt(index);
  }
  return result;
}

async function readStatus(response: Response): Promise<PushStatus> {
  const payload = (await response.json().catch(() => null)) as
    (PushStatus & { error?: string }) | null;
  if (!response.ok || !payload) {
    throw new Error(payload?.error ?? "Notification settings could not be loaded.");
  }
  return payload;
}

function supported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function subscriptionUsesKey(subscription: PushSubscription, publicKey: string): boolean {
  const configured = applicationServerKey(publicKey);
  const current = subscription.options.applicationServerKey;
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return (
    bytes.length === configured.length && bytes.every((value, index) => value === configured[index])
  );
}

async function readyRegistration(timeoutMs = 3_000): Promise<ServiceWorkerRegistration | null> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs);
    })
  ]);
}

export async function removePushSubscriptionEverywhere(
  removeServer: () => Promise<unknown>,
  removeBrowser: () => Promise<boolean>
): Promise<{ serverRemoved: boolean; browserRemoved: boolean; serverResult: unknown | null }> {
  const [server, browser] = await Promise.allSettled([removeServer(), removeBrowser()]);
  return {
    serverRemoved: server.status === "fulfilled",
    browserRemoved: browser.status === "fulfilled" && browser.value,
    serverResult: server.status === "fulfilled" ? server.value : null
  };
}

export function NotificationSettings({ readOnly }: { readOnly: boolean }) {
  const [viewState, setViewState] = useState<ViewState>("loading");
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [cleanupEndpoint, setCleanupEndpoint] = useState<string | null>(null);
  const [subscriptionOwned, setSubscriptionOwned] = useState(false);
  const [pending, setPending] = useState(false);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const nextStatus = await readStatus(
          await fetch("/api/push-subscriptions", { cache: "no-store" })
        );
        if (cancelled) return;
        setStatus(nextStatus);
        if (!supported()) {
          setViewState(nextStatus.available ? "unsupported" : "unavailable");
          return;
        }
        const registration = await readyRegistration();
        if (!registration) {
          setViewState(nextStatus.available ? "worker_unavailable" : "unavailable");
          return;
        }
        const browserSubscription = (await registration.pushManager.getSubscription()) ?? null;
        if (cancelled) return;
        setSubscription(browserSubscription);
        if (!nextStatus.available) {
          setViewState(browserSubscription ? "deployment_paused" : "unavailable");
          return;
        }
        if (Notification.permission === "denied") {
          setViewState("denied");
          return;
        }
        if (!browserSubscription) {
          setViewState("not_enabled");
          return;
        }
        const browserSubscriptionJson = browserSubscription.toJSON();
        const ownership = await readStatus(
          await fetch("/api/push-subscriptions", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              endpoint: browserSubscription.endpoint,
              keys: browserSubscriptionJson.keys,
              expirationTime: browserSubscription.expirationTime
            })
          })
        );
        if (cancelled) return;
        const owned =
          ownership.subscribed &&
          Boolean(nextStatus.vapidPublicKey) &&
          subscriptionUsesKey(browserSubscription, nextStatus.vapidPublicKey!);
        setSubscriptionOwned(owned);
        setViewState(owned ? "enabled" : "not_enabled");
      } catch (failure) {
        if (!cancelled) {
          setError(
            failure instanceof Error
              ? failure.message
              : "Notification settings could not be loaded."
          );
          setViewState("unavailable");
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    if (!status?.available || !status.vapidPublicKey || pending || readOnly || !online) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (!supported()) {
        setViewState("unsupported");
        return;
      }
      const permission =
        Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") {
        setViewState(permission === "denied" ? "denied" : "not_enabled");
        return;
      }
      const registration = await readyRegistration();
      if (!registration) {
        setViewState("worker_unavailable");
        throw new Error("The notification worker is unavailable.");
      }
      let currentSubscription = await registration.pushManager.getSubscription();
      if (
        currentSubscription &&
        (!subscriptionOwned || !subscriptionUsesKey(currentSubscription, status.vapidPublicKey))
      ) {
        await currentSubscription.unsubscribe();
        currentSubscription = null;
      }
      const nextSubscription =
        currentSubscription ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(status.vapidPublicKey)
        }));
      const json = nextSubscription.toJSON();
      const nextStatus = await readStatus(
        await fetch("/api/push-subscriptions", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            endpoint: nextSubscription.endpoint,
            expirationTime: nextSubscription.expirationTime,
            keys: json.keys
          })
        })
      );
      setSubscription(nextSubscription);
      setSubscriptionOwned(true);
      setStatus((current) =>
        current
          ? {
              ...current,
              subscribed: true,
              subscriptionCount: Math.max(1, current.subscriptionCount)
            }
          : nextStatus
      );
      setViewState("enabled");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Notifications could not be enabled.");
    } finally {
      setPending(false);
    }
  }

  async function disable() {
    const endpoint = subscription?.endpoint ?? cleanupEndpoint;
    if (!endpoint || pending || !online) return;
    setPending(true);
    setError(null);
    try {
      const removal = await removePushSubscriptionEverywhere(
        async () =>
          readStatus(
            await fetch("/api/push-subscriptions", {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ endpoint })
            })
          ),
        async () => (subscription ? subscription.unsubscribe() : true)
      );
      const serverStatus = removal.serverResult as PushStatus | null;
      if (removal.browserRemoved) {
        setSubscription(null);
        setSubscriptionOwned(false);
        setViewState(status?.available ? "not_enabled" : "unavailable");
      }
      if (removal.serverRemoved) {
        setCleanupEndpoint(null);
        setSubscriptionOwned(false);
        if (serverStatus?.removed) {
          setStatus((current) =>
            current
              ? {
                  ...current,
                  subscribed: current.subscriptionCount > 1,
                  subscriptionCount: Math.max(0, current.subscriptionCount - 1)
                }
              : current
          );
        }
      } else if (removal.browserRemoved) {
        setCleanupEndpoint(endpoint);
      }
      if (!removal.serverRemoved && removal.browserRemoved) {
        setError(
          "Disabled in this browser, but Uredan could not remove the saved subscription. Retry server cleanup after the service recovers."
        );
      } else if (removal.serverRemoved && !removal.browserRemoved) {
        setError(
          "Uredan removed the saved subscription, but this browser could not unsubscribe. Retry the browser cleanup."
        );
      } else if (!removal.serverRemoved && !removal.browserRemoved) {
        throw new Error("Notifications could not be disabled in Uredan or this browser.");
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Notifications could not be disabled.");
    } finally {
      setPending(false);
    }
  }

  const description = notificationDescription({
    cleanupPending: cleanupEndpoint !== null,
    status,
    viewState
  });

  return (
    <section aria-labelledby="notification-settings-heading">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="notification-settings-heading" className="text-base font-semibold">
            Notifications
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{description}</p>
        </div>
        {viewState === "loading" ? (
          <LoaderCircleIcon
            className="mt-1 size-4 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : null}
      </div>
      <div className="mt-4">
        {subscription || cleanupEndpoint ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending || !online}
            onClick={() => void disable()}
          >
            <BellOffIcon />
            {pending
              ? "Disabling…"
              : cleanupEndpoint && !subscription
                ? "Retry server cleanup"
                : "Disable on this browser"}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={
              pending ||
              !online ||
              readOnly ||
              viewState === "loading" ||
              viewState === "unavailable" ||
              viewState === "unsupported" ||
              viewState === "worker_unavailable" ||
              viewState === "denied"
            }
            onClick={() => void enable()}
          >
            <BellIcon />
            {pending ? "Enabling…" : "Enable notifications"}
          </Button>
        )}
      </div>
      {!online ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Connect to the internet to change this browser's subscription.
        </p>
      ) : readOnly && viewState !== "enabled" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Notification opt-in is unavailable while the planner is read-only.
        </p>
      ) : null}
      {error ? (
        <div className="mt-3">
          <InlineError>{error}</InlineError>
        </div>
      ) : null}
    </section>
  );
}
