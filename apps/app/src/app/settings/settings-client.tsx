"use client";

import type { BillingMode } from "@/lib/billing-mode";
import {
  ProductShellActions,
  useProductShellAccount
} from "@/components/authenticated-product-shell";
import {
  RouteQuickAdd,
  type RouteQuickAddOfflineQueueState,
  type RouteQuickAddProps
} from "@/components/route-quick-add";
import { downloadAccountExport } from "@/lib/account-export-client";
import { errorMessage } from "@/lib/error-message";
import { restoreFocusAfterPendingAction } from "@/lib/pending-action-focus";
import {
  activatePlannerReplicaSession,
  preparePlannerReplicaForSessionEnd,
  recoverPlannerReplicaSession
} from "@/lib/planner-replica";
import {
  offlineCaptureSignOutWarning,
  requiresOfflineCaptureSignOutWarning
} from "@/lib/offline-sign-out";
import { getAuthClient } from "@uredan/auth/client";
import {
  colorModes,
  normalizeAppearancePreferences,
  visualThemes,
  type AppearancePreferences,
  type ColorMode,
  type VisualTheme
} from "@uredan/brand";
import {
  Button,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  InlineError,
  Input,
  PricingCard,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  Textarea,
  formatPlannedDuration,
  parsePlannedDurationInput,
  notifications,
  type PricingPlan,
  type PricingPlanKey,
  buttonVariants,
  cn
} from "@uredan/ui";
import {
  CheckIcon,
  Clock3Icon,
  DownloadIcon,
  ExternalLinkIcon,
  Globe2Icon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SunIcon,
  Trash2Icon
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";

import { ThemePreferenceSync, useThemeRuntime } from "@/components/theme-runtime";
import {
  ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH,
  setAssistantHandoffMessages,
  useAssistantHandoffMessages
} from "@/lib/assistant-handoff-preference";
import {
  setCompletionCelebrationEnabled,
  useCompletionCelebrationPreference
} from "@/lib/completion-celebration-preference";
import {
  setSoundFeedbackEnabled,
  useSoundFeedbackPreference
} from "@/lib/sound-feedback-preference";
import {
  usePlannerQuickLinksPreference,
  type PlannerQuickLinksAccountState
} from "@/lib/planner-quick-links";
import { NotificationSettings } from "./notification-settings";
import {
  StatusSettingsSection,
  type StatusCatalogView,
  type StatusSettingsList
} from "./status-settings-section";

import {
  CalendarIntegrationsController,
  type CalendarIntegrationsControllerProps
} from "./calendar-integrations-controller";
import { McpAccessController, type McpAccessControllerProps } from "./mcp-access-controller";
import {
  GithubIntegrationsController,
  type GithubIntegrationsControllerProps
} from "./github-integrations-controller";
import {
  GmailIntegrationsController,
  type GmailIntegrationsControllerProps
} from "./gmail-integrations-controller";
import { activateSettingsSessionForMcpResume, mcpResumeRelayPath } from "./mcp-resume";
import { settingsSectionPath, type SettingsSectionId } from "./settings-sections";
import {
  LinearIntegrationsController,
  type LinearIntegrationsControllerProps
} from "./linear-integrations-controller";
import {
  SlackIntegrationsController,
  type SlackIntegrationsControllerProps
} from "./slack-integrations-controller";
import {
  browserSupportedTimezoneIds,
  buildTimezoneOptionGroups,
  timezoneSelectionLabel
} from "./timezone-options";

const plans: PricingPlan[] = [
  {
    key: "weekly_eur",
    name: "Weekly",
    price: "€9.99",
    interval: "/ week",
    description: "A flexible weekly subscription.",
    billingNote: "€9.99 charged every week",
    features: ["Full planner access", "Braindump and rollover", "Cancel any time"]
  },
  {
    key: "annual_eur",
    name: "Annual",
    price: "€7.99",
    interval: "/ week",
    description: "One annual payment, with the lowest weekly equivalent.",
    weeklyEquivalent: "€7.99/week equivalent",
    billingNote: "€407.49 charged once per year",
    badge: "Best value",
    features: ["Full planner access", "Braindump and rollover", "Best annual value"]
  }
];

export type SettingsClientProps = {
  activeSection: SettingsSectionId;
  appearance: AppearancePreferences;
  user: { id: string; name: string; email: string };
  subscription: {
    plan: PricingPlanKey | null;
    status: string;
    periodEnd: string | null;
    hasBillingAccount: boolean;
  };
  billingMode: BillingMode;
  replicaSessionBinding: string | null;
  resumeMcp?: boolean;
  timezone: string;
  workingHours: { startMinutes: number; endMinutes: number };
  planningIncrementMinutes: 5 | 10 | 15 | 30 | 60;
  dailyCapacityMinutes: number;
  automaticDurationEnabled: boolean;
  initialPlannerQuickLinks?: PlannerQuickLinksAccountState | null;
  statusSettings: {
    catalog: StatusCatalogView;
    lists: StatusSettingsList[];
    readOnly: boolean;
    mock?: boolean;
  } | null;
  calendarAccess?: Omit<
    CalendarIntegrationsControllerProps,
    "timeZone" | "replicaOwnerId" | "replicaSessionBinding"
  >;
  gmailAccess?: Omit<GmailIntegrationsControllerProps, "timeZone">;
  githubAccess?: GithubIntegrationsControllerProps;
  linearAccess?: Omit<LinearIntegrationsControllerProps, "timeZone">;
  slackAccess?: Omit<SlackIntegrationsControllerProps, "timeZone">;
  mcpAccess?: Omit<McpAccessControllerProps, "timeZone">;
  quickAdd: RouteQuickAddProps;
};

const colorModeOptions: {
  value: ColorMode;
  label: string;
  description: string;
  icon: typeof MonitorIcon;
}[] = [
  {
    value: "system",
    label: "System",
    description: "Match this device",
    icon: MonitorIcon
  },
  {
    value: "light",
    label: "Light",
    description: "Always use light surfaces",
    icon: SunIcon
  },
  {
    value: "dark",
    label: "Dark",
    description: "Always use dark surfaces",
    icon: MoonIcon
  }
];

const visualThemeOptions: {
  value: VisualTheme;
  label: string;
  description: string;
}[] = [
  { value: "neutral", label: "Neutral", description: "Quiet Stone surfaces" },
  { value: "ocean", label: "Ocean", description: "Soft blue atmosphere" },
  { value: "violet", label: "Violet", description: "Calm violet atmosphere" },
  { value: "aurora", label: "Aurora", description: "Blue, violet, and mint" },
  { value: "ember", label: "Ember", description: "Rose, amber, and plum" },
  { value: "time", label: "Time of day", description: "Hues follow your local day" }
];

function canonicalBrowserTimezone(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en", { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return timezone;
  }
}

function timezoneOffsetLabel(timezone: string): string {
  try {
    const offset = new Intl.DateTimeFormat("en", {
      timeZone: timezone,
      timeZoneName: "shortOffset"
    })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return offset?.replace("GMT", "UTC") ?? "UTC offset unavailable";
  } catch {
    return "UTC offset unavailable";
  }
}

function minutesToTime(minutes: number): string {
  if (minutes === 1440) return "24:00";
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function timeToMinutes(value: string): number | null {
  if (value === "24:00") return 1440;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function subscribeToBrowserTimezone(): () => void {
  return () => undefined;
}

function getBrowserTimezone(): string | null {
  const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return detected ? canonicalBrowserTimezone(detected) : null;
}

function getServerTimezone(): null {
  return null;
}

export function SettingsClient({
  activeSection,
  appearance,
  user,
  subscription,
  billingMode,
  replicaSessionBinding,
  resumeMcp = false,
  timezone,
  workingHours,
  planningIncrementMinutes,
  dailyCapacityMinutes,
  automaticDurationEnabled,
  initialPlannerQuickLinks = null,
  statusSettings,
  calendarAccess,
  gmailAccess,
  githubAccess,
  linearAccess,
  slackAccess,
  mcpAccess,
  quickAdd
}: SettingsClientProps) {
  const router = useRouter();
  const colorModeRadioName = useId();
  const colorModeDescriptionId = useId();
  const visualThemeRadioName = useId();
  const visualThemeDescriptionId = useId();
  const themeRuntime = useThemeRuntime();
  const completionCelebration = useCompletionCelebrationPreference();
  const soundFeedback = useSoundFeedbackPreference();
  const savedAssistantCopy = useAssistantHandoffMessages();
  const [assistantPrefixDraft, setAssistantPrefixDraft] = useState<string | null>(null);
  const [assistantSuffixDraft, setAssistantSuffixDraft] = useState<string | null>(null);
  const [assistantCopyMessage, setAssistantCopyMessage] = useState<string | null>(null);
  const assistantPrefix = assistantPrefixDraft ?? savedAssistantCopy.prefix;
  const assistantSuffix = assistantSuffixDraft ?? savedAssistantCopy.suffix;
  const plannerQuickLinks = usePlannerQuickLinksPreference({
    initialAccountState: initialPlannerQuickLinks,
    mode: quickAdd.mode,
    ownerId: user.id
  });
  const [checkoutPlan, setCheckoutPlan] = useState<PricingPlanKey | null>(null);
  const [portalPending, setPortalPending] = useState(false);
  const [exportPending, setExportPending] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportPendingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [signOutWarningOpen, setSignOutWarningOpen] = useState(false);
  const [signOutPending, setSignOutPending] = useState(false);
  const [offlineCopyError, setOfflineCopyError] = useState<string | null>(null);
  const [offlineQueueState, setOfflineQueueState] = useState<RouteQuickAddOfflineQueueState>(
    () => ({
      initialized: quickAdd.mode !== "live",
      checkFailed: false,
      captureCount: 0,
      needsAttentionCount: 0,
      copyAllTitles: async () => ""
    })
  );
  const [savedTimezone, setSavedTimezone] = useState(timezone);
  const [timezoneSelection, setTimezoneSelection] = useState(timezone);
  const [timezonePending, setTimezonePending] = useState(false);
  const timezonePendingRef = useRef(false);
  const mcpResumeStartedRef = useRef(false);
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [timezoneMessage, setTimezoneMessage] = useState<string | null>(null);
  const [workingStart, setWorkingStart] = useState(() => minutesToTime(workingHours.startMinutes));
  const [workingEnd, setWorkingEnd] = useState(() => minutesToTime(workingHours.endMinutes));
  const [savedWorkingHours, setSavedWorkingHours] = useState(workingHours);
  const [workingHoursPending, setWorkingHoursPending] = useState(false);
  const [workingHoursError, setWorkingHoursError] = useState<string | null>(null);
  const [workingHoursMessage, setWorkingHoursMessage] = useState<string | null>(null);
  const [planningIncrement, setPlanningIncrement] = useState(planningIncrementMinutes);
  const [savedPlanningIncrement, setSavedPlanningIncrement] = useState(planningIncrementMinutes);
  const [planningIncrementPending, setPlanningIncrementPending] = useState(false);
  const [planningIncrementError, setPlanningIncrementError] = useState<string | null>(null);
  const [planningIncrementMessage, setPlanningIncrementMessage] = useState<string | null>(null);
  const [dailyCapacity, setDailyCapacity] = useState(() =>
    formatPlannedDuration(dailyCapacityMinutes)
  );
  const [savedDailyCapacity, setSavedDailyCapacity] = useState(dailyCapacityMinutes);
  const [dailyCapacityPending, setDailyCapacityPending] = useState(false);
  const [dailyCapacityError, setDailyCapacityError] = useState<string | null>(null);
  const [dailyCapacityMessage, setDailyCapacityMessage] = useState<string | null>(null);
  const [automaticDuration, setAutomaticDuration] = useState(automaticDurationEnabled);
  const [savedAutomaticDuration, setSavedAutomaticDuration] = useState(automaticDurationEnabled);
  const [automaticDurationPending, setAutomaticDurationPending] = useState(false);
  const [automaticDurationError, setAutomaticDurationError] = useState<string | null>(null);
  const [automaticDurationMessage, setAutomaticDurationMessage] = useState<string | null>(null);
  const [mismatchDismissed, setMismatchDismissed] = useState(false);
  const [savedAppearance, setSavedAppearance] = useState(() =>
    normalizeAppearancePreferences(appearance)
  );
  const [appearanceSelection, setAppearanceSelection] = useState(() =>
    normalizeAppearancePreferences(appearance)
  );
  const [appearancePending, setAppearancePending] = useState(false);
  const appearancePendingRef = useRef(false);
  const [appearanceError, setAppearanceError] = useState<string | null>(null);
  const [appearanceMessage, setAppearanceMessage] = useState<string | null>(null);
  const browserTimezone = useSyncExternalStore(
    subscribeToBrowserTimezone,
    getBrowserTimezone,
    getServerTimezone
  );
  const savedTimezoneOffset = browserTimezone === null ? null : timezoneOffsetLabel(savedTimezone);
  const timezoneGroups = useMemo(
    () =>
      buildTimezoneOptionGroups(browserSupportedTimezoneIds(), [
        savedTimezone,
        timezoneSelection,
        ...(browserTimezone ? [browserTimezone] : [])
      ]),
    [browserTimezone, savedTimezone, timezoneSelection]
  );
  const billingUnavailable = billingMode === "disabled";
  const timezoneMismatch =
    browserTimezone !== null &&
    browserTimezone !== canonicalBrowserTimezone(savedTimezone) &&
    !mismatchDismissed;
  const preferencePending =
    appearancePending ||
    timezonePending ||
    workingHoursPending ||
    planningIncrementPending ||
    dailyCapacityPending;
  const signOutWarning = offlineCaptureSignOutWarning(offlineQueueState);
  const handleOfflineQueueStateChange = useCallback((state: RouteQuickAddOfflineQueueState) => {
    setOfflineQueueState(state);
  }, []);

  useProductShellAccount({
    name: user.name,
    email: user.email,
    onOpenBilling: () => router.push(settingsSectionPath("subscription")),
    onOpenSettings: () => router.push(settingsSectionPath("profile")),
    onSignOut: requestSignOut
  });

  useEffect(() => {
    let cancelled = false;
    void activateSettingsSessionForMcpResume({
      activate: async () => {
        if (replicaSessionBinding) {
          await activatePlannerReplicaSession(user.id, replicaSessionBinding);
        }
      },
      isCancelled: () => cancelled,
      onActivationError: () => {
        setSessionError("This planner session could not be activated. Reload and try again.");
      },
      relay: () => {
        if (mcpResumeStartedRef.current) return;
        mcpResumeStartedRef.current = true;
        window.location.replace(mcpResumeRelayPath);
      },
      resumeRequested: resumeMcp
    });
    return () => {
      cancelled = true;
    };
  }, [replicaSessionBinding, resumeMcp, user.id]);

  async function recoverCurrentReplicaSession(): Promise<boolean> {
    if (!replicaSessionBinding) return false;
    try {
      await recoverPlannerReplicaSession(user.id, replicaSessionBinding);
      return true;
    } catch {
      return false;
    }
  }

  async function openEndpoint(path: string, body?: object) {
    const response = await fetch(path, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const payload = (await response.json()) as { url?: string; error?: string };
    if (!response.ok || !payload.url) throw new Error(payload.error ?? "The request failed.");
    window.location.assign(payload.url);
  }

  async function startCheckout(plan: PricingPlanKey) {
    const trigger = document.activeElement;
    setCheckoutPlan(plan);
    try {
      await openEndpoint("/api/billing/checkout", { plan });
    } catch (checkoutError) {
      notifications.error("Checkout could not be opened", {
        id: "settings-checkout",
        description: checkoutError instanceof Error ? checkoutError.message : "Please try again."
      });
      setCheckoutPlan(null);
      restoreFocusAfterPendingAction(trigger);
    }
  }

  async function openPortal() {
    const trigger = document.activeElement;
    setPortalPending(true);
    try {
      await openEndpoint("/api/billing/portal");
    } catch (portalError) {
      notifications.error("Billing portal could not be opened", {
        id: "settings-billing-portal",
        description: portalError instanceof Error ? portalError.message : "Please try again."
      });
      setPortalPending(false);
      restoreFocusAfterPendingAction(trigger);
    }
  }

  async function completeSignOut(discardPending = false) {
    setOfflineCopyError(null);
    let localReplicaCleared = false;
    setSignOutPending(true);
    try {
      const result = await preparePlannerReplicaForSessionEnd(user.id, {
        discardPending,
        sessionBinding: replicaSessionBinding
      });
      if (result.status === "blocked") {
        throw new Error(
          "Open the planner to finish, review, or discard saved device changes before signing out."
        );
      }
      localReplicaCleared = result.hadReplica || result.fenced;
      await getAuthClient().signOut();
      window.location.assign("/sign-in");
    } catch (signOutError) {
      const message = signOutError instanceof Error ? signOutError.message : "Sign out failed.";
      const recovered = localReplicaCleared && (await recoverCurrentReplicaSession());
      notifications.error("Sign out could not be completed", {
        id: "settings-sign-out",
        description: recovered
          ? `${message} This device’s saved planner was cleared; reload the planner online to restore server data.`
          : localReplicaCleared
            ? `${message} Sign-out could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try again.`
            : message,
        duration: localReplicaCleared ? Number.POSITIVE_INFINITY : undefined
      });
      setSignOutPending(false);
    }
  }

  function requestSignOut() {
    if (requiresOfflineCaptureSignOutWarning(offlineQueueState)) {
      setOfflineCopyError(null);
      setSignOutWarningOpen(true);
      return;
    }
    void completeSignOut();
  }

  async function copyOfflineTitles() {
    setOfflineCopyError(null);
    try {
      const titles = await offlineQueueState.copyAllTitles();
      if (!titles || !navigator.clipboard) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(titles);
    } catch (copyError) {
      setOfflineCopyError(
        copyError instanceof Error ? copyError.message : "The local titles could not be copied."
      );
    }
  }

  async function exportAccountData() {
    if (exportPendingRef.current) return;
    exportPendingRef.current = true;
    setExportPending(true);
    setExportMessage(null);
    setExportError(null);
    try {
      const result = await downloadAccountExport();
      if (result.status === "downloaded") setExportMessage("Export downloaded.");
      else setExportError(result.message);
    } finally {
      exportPendingRef.current = false;
      setExportPending(false);
    }
  }

  async function deleteAccount() {
    setDeleting(true);
    setDeleteError(null);
    let localReplicaPurged = false;
    try {
      const result = await preparePlannerReplicaForSessionEnd(user.id, {
        discardPending: true,
        sessionBinding: replicaSessionBinding
      });
      localReplicaPurged = result.status === "cleared" && (result.hadReplica || result.fenced);
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: replicaSessionBinding ? { "content-type": "application/json" } : undefined,
        body: replicaSessionBinding
          ? JSON.stringify({ scopeToken: replicaSessionBinding })
          : undefined
      });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error ?? "Account deletion failed.");
      }
      window.location.assign("/sign-in?deleted=1");
    } catch (deleteFailure) {
      const message = errorMessage(deleteFailure, "Account deletion failed.");
      const recovered = localReplicaPurged && (await recoverCurrentReplicaSession());
      setDeleteError(
        recovered
          ? `${message} This device’s saved planner was cleared; open the planner online to restore server data.`
          : localReplicaPurged
            ? `${message} Account deletion could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try again.`
            : message
      );
      setDeleting(false);
    }
  }

  function handleDeleteDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen && deleting) return;
    setDeleteError(null);
    setDeleteDialogOpen(nextOpen);
  }

  async function saveTimezone(nextTimezone = timezoneSelection) {
    const candidate = nextTimezone.trim();
    if (!candidate || timezonePendingRef.current || appearancePendingRef.current) return;

    timezonePendingRef.current = true;
    setTimezonePending(true);
    setTimezoneError(null);
    setTimezoneMessage(null);
    setTimezoneSelection(candidate);

    try {
      const response = await fetch("/api/preferences", {
        method: "PATCH",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ timezone: candidate })
      });
      const payload = (await response.json()) as {
        timezone?: string;
        colorMode?: string;
        visualTheme?: string;
        error?: string;
      };
      if (
        !response.ok ||
        !payload.timezone ||
        !payload.colorMode ||
        !payload.visualTheme ||
        !colorModes.includes(payload.colorMode as ColorMode) ||
        !visualThemes.includes(payload.visualTheme as VisualTheme)
      ) {
        throw new Error(payload.error ?? "The time zone could not be updated.");
      }

      const canonicalAppearance = normalizeAppearancePreferences(payload);
      setSavedTimezone(payload.timezone);
      setTimezoneSelection(payload.timezone);
      setSavedAppearance(canonicalAppearance);
      setAppearanceSelection(canonicalAppearance);
      setTimezoneMessage(`Time zone updated to ${payload.timezone}.`);
      setMismatchDismissed(false);
      themeRuntime.commitAppearance(canonicalAppearance, payload.timezone);
    } catch (timezoneUpdateError) {
      setTimezoneError(
        timezoneUpdateError instanceof Error
          ? timezoneUpdateError.message
          : "The time zone could not be updated."
      );
    } finally {
      timezonePendingRef.current = false;
      setTimezonePending(false);
    }
  }

  function submitTimezone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveTimezone();
  }

  async function saveWorkingHours(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const startMinutes = timeToMinutes(workingStart);
    const endMinutes = timeToMinutes(workingEnd);
    if (
      startMinutes === null ||
      endMinutes === null ||
      startMinutes < 0 ||
      endMinutes > 1440 ||
      startMinutes >= endMinutes ||
      startMinutes % 15 !== 0 ||
      endMinutes % 15 !== 0
    ) {
      setWorkingHoursError("Choose a same-day window in 15-minute increments.");
      return;
    }
    setWorkingHoursPending(true);
    setWorkingHoursError(null);
    setWorkingHoursMessage(null);
    try {
      const response = await fetch("/api/preferences/working-hours", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ startMinutes, endMinutes })
      });
      const payload = (await response.json()) as {
        workingHours?: { startMinutes: number; endMinutes: number };
        error?: string;
      };
      if (!response.ok || !payload.workingHours) {
        throw new Error(payload.error ?? "Working hours could not be updated.");
      }
      setSavedWorkingHours(payload.workingHours);
      setWorkingStart(minutesToTime(payload.workingHours.startMinutes));
      setWorkingEnd(minutesToTime(payload.workingHours.endMinutes));
      setWorkingHoursMessage("Working hours saved.");
    } catch (error) {
      setWorkingHoursError(errorMessage(error, "Working hours could not be updated."));
    } finally {
      setWorkingHoursPending(false);
    }
  }

  async function savePlanningIncrement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPlanningIncrementPending(true);
    setPlanningIncrementError(null);
    setPlanningIncrementMessage(null);
    try {
      const response = await fetch("/api/preferences/planning-increment", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ planningIncrementMinutes: planningIncrement })
      });
      const payload = (await response.json()) as {
        planningIncrementMinutes?: 5 | 10 | 15 | 30 | 60;
        error?: string;
      };
      if (!response.ok || payload.planningIncrementMinutes === undefined) {
        throw new Error(payload.error ?? "Planning increment could not be updated.");
      }
      setSavedPlanningIncrement(payload.planningIncrementMinutes);
      setPlanningIncrement(payload.planningIncrementMinutes);
      setPlanningIncrementMessage("Planning increment saved.");
    } catch (error) {
      setPlanningIncrementError(errorMessage(error, "Planning increment could not be updated."));
    } finally {
      setPlanningIncrementPending(false);
    }
  }

  async function saveDailyCapacity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePlannedDurationInput(dailyCapacity);
    if (parsed.error || parsed.minutes === null || parsed.minutes < 15 || parsed.minutes > 1440) {
      setDailyCapacityError("Enter a daily capacity from 15 minutes to 24 hours.");
      return;
    }
    setDailyCapacityPending(true);
    setDailyCapacityError(null);
    setDailyCapacityMessage(null);
    try {
      const response = await fetch("/api/preferences/daily-capacity", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dailyCapacityMinutes: parsed.minutes })
      });
      const payload = (await response.json()) as {
        dailyCapacityMinutes?: number;
        error?: string;
      };
      if (!response.ok || payload.dailyCapacityMinutes === undefined) {
        throw new Error(payload.error ?? "Daily capacity could not be updated.");
      }
      setSavedDailyCapacity(payload.dailyCapacityMinutes);
      setDailyCapacity(formatPlannedDuration(payload.dailyCapacityMinutes));
      setDailyCapacityMessage("Daily capacity saved.");
    } catch (error) {
      setDailyCapacityError(errorMessage(error, "Daily capacity could not be updated."));
    } finally {
      setDailyCapacityPending(false);
    }
  }

  async function saveAutomaticDuration(enabled: boolean) {
    if (automaticDurationPending || enabled === savedAutomaticDuration) return;
    const previous = savedAutomaticDuration;
    setAutomaticDuration(enabled);
    setAutomaticDurationPending(true);
    setAutomaticDurationError(null);
    setAutomaticDurationMessage(null);
    try {
      const response = await fetch("/api/preferences/automatic-duration", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ automaticDurationEnabled: enabled })
      });
      const payload = (await response.json()) as {
        automaticDurationEnabled?: boolean;
        error?: string;
      };
      if (!response.ok || payload.automaticDurationEnabled === undefined) {
        throw new Error(payload.error ?? "Automatic duration setting could not be updated.");
      }
      setAutomaticDuration(payload.automaticDurationEnabled);
      setSavedAutomaticDuration(payload.automaticDurationEnabled);
      setAutomaticDurationMessage(
        payload.automaticDurationEnabled
          ? "Automatic duration enabled."
          : "Automatic duration disabled."
      );
    } catch (error) {
      setAutomaticDuration(previous);
      setAutomaticDurationError(
        errorMessage(error, "Automatic duration setting could not be updated.")
      );
    } finally {
      setAutomaticDurationPending(false);
    }
  }

  function saveAssistantCopy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const saved = setAssistantHandoffMessages({
      prefix: assistantPrefix,
      suffix: assistantSuffix
    });
    setAssistantPrefixDraft(null);
    setAssistantSuffixDraft(null);
    setAssistantCopyMessage(
      saved.prefix || saved.suffix
        ? "Assistant copy messages saved on this device."
        : "Assistant copy messages cleared on this device."
    );
  }

  async function saveAppearance(
    property: "colorMode" | "visualTheme",
    value: ColorMode | VisualTheme
  ) {
    if (appearancePendingRef.current || timezonePendingRef.current) return;
    appearancePendingRef.current = true;
    setAppearancePending(true);
    setAppearanceError(null);
    setAppearanceMessage(null);

    const previous = savedAppearance;
    const candidate = normalizeAppearancePreferences({
      ...previous,
      [property]: value
    });
    setAppearanceSelection(candidate);
    themeRuntime.previewAppearance(candidate, savedTimezone);

    try {
      const response = await fetch("/api/preferences", {
        method: "PATCH",
        keepalive: true,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ [property]: value })
      });
      const payload = (await response.json()) as {
        timezone?: string;
        colorMode?: string;
        visualTheme?: string;
        error?: string;
      };
      if (
        !response.ok ||
        !payload.timezone ||
        !payload.colorMode ||
        !payload.visualTheme ||
        !colorModes.includes(payload.colorMode as ColorMode) ||
        !visualThemes.includes(payload.visualTheme as VisualTheme)
      ) {
        throw new Error(payload.error ?? "The appearance preference could not be updated.");
      }

      const canonical = normalizeAppearancePreferences(payload);
      setSavedAppearance(canonical);
      setAppearanceSelection(canonical);
      setSavedTimezone(payload.timezone);
      themeRuntime.commitAppearance(canonical, payload.timezone);
      setAppearanceMessage(
        property === "colorMode"
          ? `${colorModeOptions.find((option) => option.value === canonical.colorMode)?.label ?? "Appearance"} mode selected.`
          : `${visualThemeOptions.find((option) => option.value === canonical.visualTheme)?.label ?? "Theme"} selected.`
      );
    } catch (appearanceUpdateError) {
      setAppearanceSelection(previous);
      themeRuntime.previewAppearance(previous, savedTimezone);
      setAppearanceError(
        appearanceUpdateError instanceof Error
          ? appearanceUpdateError.message
          : "The appearance preference could not be updated."
      );
    } finally {
      appearancePendingRef.current = false;
      setAppearancePending(false);
    }
  }

  return (
    <>
      <ThemePreferenceSync appearance={appearance} timeZone={timezone} />
      <ProductShellActions>
        <RouteQuickAdd
          {...quickAdd}
          portalMobileTrigger
          productShellDesktopTrigger
          onOfflineQueueStateChange={handleOfflineQueueStateChange}
        />
      </ProductShellActions>

      {sessionError ? (
        <div
          role="alert"
          className="rounded-lg border border-error-border bg-error-surface px-4 py-3 text-sm text-error-foreground"
        >
          {sessionError}
        </div>
      ) : null}

      {activeSection === "profile" ? (
        <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
          <h2 className="text-base font-semibold">Profile</h2>
          <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Name</dt>
              <dd className="mt-1 font-medium">{user.name}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="mt-1 font-medium">{user.email}</dd>
            </div>
          </dl>
          <div className="mt-5 border-t pt-5">
            <form onSubmit={submitTimezone} className="max-w-xl">
              <div className="flex items-center gap-2">
                <Globe2Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <label htmlFor="profile-timezone" className="text-sm font-medium">
                  Time zone
                </label>
              </div>
              <p id="profile-timezone-description" className="mt-1 text-sm text-muted-foreground">
                Controls planner dates, rollover, reminders, recurring schedules, and the time-based
                logo. Changing it preserves saved wall-clock dates and times in the new zone, so
                their absolute schedule and delivery instants can shift. Choose the city or region
                whose local time Uredan should use.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Current: <span className="font-mono">{savedTimezone}</span>
                {savedTimezoneOffset ? ` (${savedTimezoneOffset})` : null}
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Select
                  value={timezoneSelection}
                  disabled={preferencePending}
                  onValueChange={(value) => {
                    if (!value) return;
                    setTimezoneSelection(value);
                    setTimezoneError(null);
                    setTimezoneMessage(null);
                  }}
                >
                  <SelectTrigger
                    id="profile-timezone"
                    className="h-11 w-full min-w-0 sm:h-10 sm:flex-1"
                    aria-describedby={[
                      "profile-timezone-description",
                      timezoneError ? "profile-timezone-error" : null,
                      timezoneMessage ? "profile-timezone-status" : null
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    aria-invalid={Boolean(timezoneError)}
                  >
                    <span className="truncate">{timezoneSelectionLabel(timezoneSelection)}</span>
                  </SelectTrigger>
                  <SelectContent align="start" className="max-w-[calc(100vw-2rem)] sm:w-[30rem]">
                    {timezoneGroups.map((group) => (
                      <SelectGroup key={group.id}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            <span className="flex min-w-0 flex-1 items-baseline justify-between gap-4">
                              <span>{option.label}</span>
                              <span className="break-all text-right font-mono text-xs text-muted-foreground">
                                {option.identifier}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="submit"
                  disabled={
                    preferencePending ||
                    !timezoneSelection.trim() ||
                    timezoneSelection.trim() === savedTimezone
                  }
                >
                  {timezonePending ? "Saving…" : "Save time zone"}
                </Button>
              </div>
              {timezoneError ? (
                <p
                  id="profile-timezone-error"
                  className="mt-2 text-sm text-error-foreground"
                  role="alert"
                >
                  {timezoneError}
                </p>
              ) : null}
              {timezoneMessage ? (
                <p
                  id="profile-timezone-status"
                  className="mt-2 text-sm text-muted-foreground"
                  role="status"
                  aria-live="polite"
                >
                  {timezoneMessage}
                </p>
              ) : null}
            </form>
          </div>
        </section>
      ) : null}

      {activeSection === "planning" ? (
        <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
          <h2 className="text-base font-semibold">Planning</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Set the hours and rounding Uredan uses to arrange tasks in Timeline.
          </p>
          <div className="mt-5">
            <form onSubmit={saveWorkingHours} className="max-w-xl">
              <div className="flex items-center gap-2">
                <Clock3Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-medium">Working hours</span>
              </div>
              <p
                id="profile-working-hours-description"
                className="mt-1 text-sm text-muted-foreground"
              >
                Highlights your normal day in Timeline. Tasks can still be planned outside this
                window.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Start</span>
                  <Input
                    type="time"
                    step={900}
                    value={workingStart}
                    disabled={preferencePending}
                    aria-describedby="profile-working-hours-description"
                    onChange={(event) => {
                      setWorkingStart(event.currentTarget.value);
                      setWorkingHoursError(null);
                      setWorkingHoursMessage(null);
                    }}
                  />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">End</span>
                  <Input
                    type="time"
                    step={900}
                    value={workingEnd}
                    disabled={preferencePending}
                    aria-describedby="profile-working-hours-description"
                    onChange={(event) => {
                      setWorkingEnd(event.currentTarget.value);
                      setWorkingHoursError(null);
                      setWorkingHoursMessage(null);
                    }}
                  />
                </label>
                <Button
                  type="submit"
                  disabled={
                    preferencePending ||
                    (workingStart === minutesToTime(savedWorkingHours.startMinutes) &&
                      workingEnd === minutesToTime(savedWorkingHours.endMinutes))
                  }
                >
                  {workingHoursPending ? "Saving…" : "Save hours"}
                </Button>
              </div>
              {workingHoursError ? (
                <p className="mt-2 text-sm text-error-foreground" role="alert">
                  {workingHoursError}
                </p>
              ) : null}
              {workingHoursMessage ? (
                <p className="mt-2 text-sm text-muted-foreground" role="status" aria-live="polite">
                  {workingHoursMessage}
                </p>
              ) : null}
            </form>

            <form onSubmit={saveDailyCapacity} className="mt-5 max-w-xl border-t pt-5">
              <div className="flex items-center gap-2">
                <Clock3Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-medium">Daily capacity</span>
              </div>
              <p
                id="profile-daily-capacity-description"
                className="mt-1 text-sm text-muted-foreground"
              >
                A neutral reference for remaining planned time. It never limits the day or scores
                your productivity.
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="min-w-48 text-sm">
                  <span className="mb-1 block text-muted-foreground">Planned time</span>
                  <Input
                    value={dailyCapacity}
                    disabled={preferencePending}
                    inputMode="text"
                    placeholder="6h"
                    aria-describedby="profile-daily-capacity-description"
                    onChange={(event) => {
                      setDailyCapacity(event.currentTarget.value);
                      setDailyCapacityError(null);
                      setDailyCapacityMessage(null);
                    }}
                  />
                </label>
                <Button
                  type="submit"
                  disabled={
                    preferencePending || dailyCapacity === formatPlannedDuration(savedDailyCapacity)
                  }
                >
                  {dailyCapacityPending ? "Saving…" : "Save capacity"}
                </Button>
              </div>
              {dailyCapacityError ? (
                <p className="mt-2 text-sm text-error-foreground" role="alert">
                  {dailyCapacityError}
                </p>
              ) : null}
              {dailyCapacityMessage ? (
                <p className="mt-2 text-sm text-muted-foreground" role="status" aria-live="polite">
                  {dailyCapacityMessage}
                </p>
              ) : null}
            </form>

            <form onSubmit={savePlanningIncrement} className="mt-5 max-w-xl border-t pt-5">
              <div className="flex items-center gap-2">
                <Clock3Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span className="text-sm font-medium">Planning increment</span>
              </div>
              <p
                id="profile-planning-increment-description"
                className="mt-1 text-sm text-muted-foreground"
              >
                Sets the rounding used when moving or resizing tasks in Plan. Five minutes keeps the
                day compact by default.
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="text-sm">
                  <span className="mb-1 block text-muted-foreground">Round to</span>
                  <Select
                    value={planningIncrement}
                    disabled={preferencePending}
                    onValueChange={(value) => {
                      setPlanningIncrement(Number(value) as 5 | 10 | 15 | 30 | 60);
                      setPlanningIncrementError(null);
                      setPlanningIncrementMessage(null);
                    }}
                  >
                    <SelectTrigger
                      className="h-10 min-w-40"
                      aria-label="Planning increment"
                      aria-describedby="profile-planning-increment-description"
                    >
                      <span className="flex items-center gap-2">
                        <Clock3Icon aria-hidden="true" />
                        {planningIncrement === 60 ? "1 hour" : `${planningIncrement} minutes`}
                      </span>
                    </SelectTrigger>
                    <SelectContent align="start">
                      {[5, 10, 15, 30, 60].map((minutes) => (
                        <SelectItem key={minutes} value={minutes}>
                          <span className="flex items-center gap-2">
                            <Clock3Icon aria-hidden="true" />
                            {minutes === 60 ? "1 hour" : `${minutes} minutes`}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <Button
                  type="submit"
                  disabled={preferencePending || planningIncrement === savedPlanningIncrement}
                >
                  {planningIncrementPending ? "Saving…" : "Save increment"}
                </Button>
              </div>
              {planningIncrementError ? (
                <p className="mt-2 text-sm text-error-foreground" role="alert">
                  {planningIncrementError}
                </p>
              ) : null}
              {planningIncrementMessage ? (
                <p className="mt-2 text-sm text-muted-foreground" role="status" aria-live="polite">
                  {planningIncrementMessage}
                </p>
              ) : null}
            </form>

            <fieldset className="mt-5 max-w-xl border-t pt-5">
              <legend className="text-sm font-medium">Automatic duration</legend>
              <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-lg border bg-background/85 px-4 py-3 outline-none transition-colors hover:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background motion-reduce:transition-none">
                <Checkbox
                  checked={automaticDuration}
                  disabled={automaticDurationPending}
                  onCheckedChange={(checked) => void saveAutomaticDuration(checked)}
                  aria-describedby="automatic-duration-description"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">
                    Set duration automatically for new tasks
                  </span>
                  <span
                    id="automatic-duration-description"
                    className="mt-0.5 block text-xs leading-5 text-muted-foreground"
                  >
                    When you do not choose a duration, Uredan uses the task text and a few similar
                    past estimates. You can edit or clear the result at any time.
                  </span>
                </span>
              </label>
              {automaticDurationError ? (
                <p className="mt-2 text-sm text-error-foreground" role="alert">
                  {automaticDurationError} Your previous setting has been restored.
                </p>
              ) : null}
              {automaticDurationMessage ? (
                <p className="mt-2 text-sm text-muted-foreground" role="status" aria-live="polite">
                  {automaticDurationMessage}
                </p>
              ) : null}
            </fieldset>

            {timezoneMismatch && browserTimezone ? (
              <aside className="mt-4 rounded-lg border bg-muted/70 p-4 text-sm text-foreground">
                <p className="font-medium">Your device time zone differs</p>
                <p className="mt-1 leading-6">
                  This device reports <span className="font-mono">{browserTimezone}</span>, while
                  Uredan uses <span className="font-mono">{savedTimezone}</span>. Your saved setting
                  stays in place unless you choose to update it.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={preferencePending}
                    onClick={() => void saveTimezone(browserTimezone)}
                  >
                    Use device time zone
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={preferencePending}
                    onClick={() => setMismatchDismissed(true)}
                  >
                    Keep saved time zone
                  </Button>
                </div>
              </aside>
            ) : null}
          </div>
        </section>
      ) : null}

      {activeSection === "statuses" && statusSettings ? (
        <StatusSettingsSection
          initialCatalog={statusSettings.catalog}
          lists={statusSettings.lists}
          readOnly={statusSettings.readOnly}
          mock={statusSettings.mock}
        />
      ) : null}

      {activeSection === "appearance" ? (
        <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
          <div>
            <h2 className="text-base font-semibold">Appearance</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
              Choose the surface brightness and a calm background atmosphere. Task cards and
              controls stay neutral and readable.
            </p>
          </div>

          <fieldset className="mt-5" aria-busy={preferencePending}>
            <legend className="text-sm font-medium">Color mode</legend>
            <p id={colorModeDescriptionId} className="mt-1 text-sm text-muted-foreground">
              System follows this device and updates automatically.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {colorModeOptions.map((option) => {
                const Icon = option.icon;
                const selected = appearanceSelection.colorMode === option.value;
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "flex min-h-14 cursor-pointer items-center gap-3 rounded-lg border bg-background/85 px-4 py-3 outline-none transition-colors motion-reduce:transition-none",
                      "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
                      selected
                        ? "border-primary ring-1 ring-primary"
                        : "hover:border-foreground/25 hover:bg-accent",
                      preferencePending && "cursor-wait opacity-60"
                    )}
                  >
                    <input
                      className="sr-only"
                      type="radio"
                      name={colorModeRadioName}
                      value={option.value}
                      checked={selected}
                      disabled={preferencePending && !selected}
                      aria-describedby={colorModeDescriptionId}
                      onChange={() => void saveAppearance("colorMode", option.value)}
                    />
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {option.description}
                      </span>
                    </span>
                    {selected ? <CheckIcon className="size-4 shrink-0" aria-hidden="true" /> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="mt-6 border-t pt-5" aria-busy={preferencePending}>
            <legend className="text-sm font-medium">Theme</legend>
            <p id={visualThemeDescriptionId} className="mt-1 text-sm text-muted-foreground">
              Ambient color appears behind Uredan surfaces. Time of day uses your saved time zone.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visualThemeOptions.map((option) => {
                const selected = appearanceSelection.visualTheme === option.value;
                return (
                  <label
                    key={option.value}
                    className={cn(
                      "cursor-pointer rounded-xl border bg-background/85 p-3 outline-none transition-colors motion-reduce:transition-none",
                      "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
                      selected
                        ? "border-primary ring-1 ring-primary"
                        : "hover:border-foreground/25 hover:bg-accent",
                      preferencePending && "cursor-wait opacity-60"
                    )}
                  >
                    <input
                      className="sr-only"
                      type="radio"
                      name={visualThemeRadioName}
                      value={option.value}
                      checked={selected}
                      disabled={preferencePending && !selected}
                      aria-describedby={visualThemeDescriptionId}
                      onChange={() => void saveAppearance("visualTheme", option.value)}
                    />
                    <span
                      className="uredan-theme-swatch block h-16 rounded-lg border"
                      data-theme-swatch={option.value}
                      aria-hidden="true"
                    />
                    <span className="mt-3 flex min-h-10 items-start gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{option.label}</span>
                        <span className="block text-xs text-muted-foreground">
                          {option.description}
                        </span>
                      </span>
                      {selected ? (
                        <CheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="mt-6 border-t pt-5">
            <legend className="text-sm font-medium">Planner</legend>
            <label className="mt-3 flex max-w-xl cursor-pointer items-start gap-3 rounded-lg border bg-background/85 px-4 py-3 outline-none transition-colors hover:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background motion-reduce:transition-none">
              <Checkbox
                checked={plannerQuickLinks.visible}
                disabled={!plannerQuickLinks.canConfigure}
                onCheckedChange={(checked) => void plannerQuickLinks.setVisible(checked)}
                aria-describedby="planner-quick-links-description"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Desktop quick-links rail</span>
                <span
                  id="planner-quick-links-description"
                  className="mt-0.5 block text-xs leading-5 text-muted-foreground"
                >
                  Show the quick-links rail in desktop Planner. Your configured views and options
                  sync across devices; mobile Views remains available.
                </span>
              </span>
            </label>
          </fieldset>

          <fieldset className="mt-6 border-t pt-5">
            <legend className="text-sm font-medium">Task completion</legend>
            <label className="mt-3 flex max-w-xl cursor-pointer items-start gap-3 rounded-lg border bg-background/85 px-4 py-3 outline-none transition-colors hover:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background motion-reduce:transition-none">
              <Checkbox
                checked={completionCelebration}
                onCheckedChange={(checked) => setCompletionCelebrationEnabled(checked)}
                aria-describedby="task-completion-confetti-description"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  Task completion confetti on this device
                </span>
                <span
                  id="task-completion-confetti-description"
                  className="mt-0.5 block text-xs leading-5 text-muted-foreground"
                >
                  Show a brief confetti burst from the completed task. Reduced-motion settings
                  always suppress the effect.
                </span>
              </span>
            </label>
          </fieldset>

          <fieldset className="mt-6 border-t pt-5">
            <legend className="text-sm font-medium">Sound feedback</legend>
            <label className="mt-3 flex max-w-xl cursor-pointer items-start gap-3 rounded-lg border bg-background/85 px-4 py-3 outline-none transition-colors hover:bg-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background motion-reduce:transition-none">
              <Checkbox
                checked={soundFeedback}
                onCheckedChange={(checked) => setSoundFeedbackEnabled(checked)}
                aria-describedby="sound-feedback-description"
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">Sound feedback on this device</span>
                <span
                  id="sound-feedback-description"
                  className="mt-0.5 block text-xs leading-5 text-muted-foreground"
                >
                  Play short tones for confirmed task completion and in-app notifications.
                </span>
              </span>
            </label>
          </fieldset>

          <form onSubmit={saveAssistantCopy} className="mt-6 max-w-xl border-t pt-5">
            <fieldset>
              <legend className="text-sm font-medium">Assistant copy</legend>
              <p
                id="assistant-copy-description"
                className="mt-1 text-sm leading-6 text-muted-foreground"
              >
                Optional text added before or after each Copy for assistant and Open in Codex
                message. These stay on this device and are not added to Copy as Markdown.
              </p>
              <label className="mt-3 grid gap-1 text-sm font-medium">
                Before each task
                <Textarea
                  value={assistantPrefix}
                  maxLength={ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH}
                  aria-describedby="assistant-copy-description"
                  placeholder="Optional context for every assistant handoff"
                  onChange={(event) => {
                    setAssistantPrefixDraft(event.currentTarget.value);
                    setAssistantCopyMessage(null);
                  }}
                />
              </label>
              <label className="mt-3 grid gap-1 text-sm font-medium">
                After each task
                <Textarea
                  value={assistantSuffix}
                  maxLength={ASSISTANT_HANDOFF_MESSAGE_MAX_LENGTH}
                  aria-describedby="assistant-copy-description"
                  placeholder="Optional closing instruction for every assistant handoff"
                  onChange={(event) => {
                    setAssistantSuffixDraft(event.currentTarget.value);
                    setAssistantCopyMessage(null);
                  }}
                />
              </label>
              <div className="mt-3 flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={
                    assistantPrefix === savedAssistantCopy.prefix &&
                    assistantSuffix === savedAssistantCopy.suffix
                  }
                >
                  Save assistant copy
                </Button>
                {assistantCopyMessage ? (
                  <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
                    {assistantCopyMessage}
                  </p>
                ) : null}
              </div>
            </fieldset>
          </form>

          {appearanceError ? (
            <p className="mt-4 text-sm text-error-foreground" role="alert">
              {appearanceError} Your previous appearance has been restored.
            </p>
          ) : null}
          <p
            className="mt-4 min-h-5 text-sm text-muted-foreground"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            {appearancePending ? "Saving appearance…" : appearanceMessage}
          </p>
        </section>
      ) : null}

      <Dialog
        open={signOutWarningOpen}
        onOpenChange={(open) => {
          if (!signOutPending) {
            setSignOutWarningOpen(open);
            if (!open) setOfflineCopyError(null);
          }
        }}
        dismissible={!signOutPending}
      >
        <DialogContent role="alertdialog" closeButtonDisabled={signOutPending} className="max-w-md">
          <DialogHeader>
            <DialogTitle>{signOutWarning.title}</DialogTitle>
            <DialogDescription>{signOutWarning.description}</DialogDescription>
          </DialogHeader>
          {offlineCopyError ? <InlineError>{offlineCopyError}</InlineError> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={signOutPending}
              onClick={() => setSignOutWarningOpen(false)}
            >
              Stay signed in
            </Button>
            {offlineQueueState.captureCount > 0 ? (
              <Button
                type="button"
                variant="outline"
                disabled={signOutPending}
                onClick={() => void copyOfflineTitles()}
              >
                Copy all titles
              </Button>
            ) : null}
            <Button
              type="button"
              variant="destructive"
              disabled={signOutPending}
              onClick={() => {
                setSignOutWarningOpen(false);
                void completeSignOut(true);
              }}
            >
              {signOutPending ? "Signing out…" : "Sign out anyway"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {activeSection === "notifications" ? (
        <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
          <NotificationSettings readOnly={!quickAdd.canWrite} />
        </section>
      ) : null}

      {activeSection === "integrations" &&
      (calendarAccess || gmailAccess || githubAccess || linearAccess || slackAccess) ? (
        <div className="space-y-6 [&>section]:mt-0">
          {gmailAccess ? (
            <GmailIntegrationsController {...gmailAccess} timeZone={savedTimezone} />
          ) : null}
          {slackAccess ? (
            <SlackIntegrationsController {...slackAccess} timeZone={savedTimezone} />
          ) : null}
          {githubAccess || linearAccess ? (
            <div role="group" aria-label="Task and work sources" className="space-y-6">
              <p className="text-sm font-medium text-muted-foreground">Task and work sources</p>
              {githubAccess ? <GithubIntegrationsController {...githubAccess} /> : null}
              {linearAccess ? (
                <LinearIntegrationsController {...linearAccess} timeZone={savedTimezone} />
              ) : null}
            </div>
          ) : null}
          {calendarAccess ? (
            <CalendarIntegrationsController
              {...calendarAccess}
              timeZone={savedTimezone}
              replicaOwnerId={user.id}
              replicaSessionBinding={replicaSessionBinding}
            />
          ) : null}
        </div>
      ) : null}

      {activeSection === "subscription" ? (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Subscription</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {subscription.plan
                  ? `Current plan: ${subscription.plan === "annual_eur" ? "Annual" : "Weekly"}`
                  : billingUnavailable
                    ? "Free alpha access stays active until subscriptions launch."
                    : "Choose a plan after your no-card trial."}
              </p>
            </div>
            {subscription.hasBillingAccount ? (
              <Button
                type="button"
                variant="outline"
                disabled={portalPending || billingUnavailable}
                onClick={() => void openPortal()}
              >
                <ExternalLinkIcon />
                {portalPending
                  ? "Opening…"
                  : billingUnavailable
                    ? "Billing unavailable"
                    : "Manage billing"}
              </Button>
            ) : null}
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {plans.map((plan) => (
              <PricingCard
                key={plan.key}
                plan={plan}
                selected={subscription.plan === plan.key}
                loading={checkoutPlan === plan.key}
                disabled={
                  billingUnavailable || checkoutPlan !== null || subscription.plan === plan.key
                }
                onSelect={(key) => void startCheckout(key)}
              />
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {billingMode === "mock"
              ? "Demo billing is enabled; no payment will be created."
              : billingUnavailable
                ? "Subscriptions are not available during alpha. No payment can be created."
                : "Secure checkout and tax handling are provided by Stripe Managed Payments."}
          </p>
        </section>
      ) : null}

      {activeSection === "ai-access" && mcpAccess ? (
        <div className="[&>section]:mt-0">
          <McpAccessController {...mcpAccess} timeZone={savedTimezone} />
        </div>
      ) : null}

      {activeSection === "account" ? (
        <section className="rounded-xl border bg-card/95 p-5 text-card-foreground backdrop-blur-sm sm:p-6">
          <h2 className="text-base font-semibold">Account</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            Manage this signed-in session or permanently remove your Uredan account.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-5"
            disabled={signOutPending}
            onClick={requestSignOut}
          >
            <LogOutIcon />
            Sign out
          </Button>

          <div className="mt-6 border-t pt-6">
            <h3 className="text-base font-semibold">Export your data</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              Download a JSON copy of your tasks, Lists, labels, statuses, planning preferences, and
              subscription status. It never includes sign-in credentials, connected-account tokens,
              payment details, or attachment files.
            </p>
            <Button
              type="button"
              variant="outline"
              className="mt-5"
              disabled={exportPending}
              focusableWhenDisabled
              aria-busy={exportPending || undefined}
              onClick={() => void exportAccountData()}
            >
              <DownloadIcon />
              {exportPending ? "Preparing export…" : "Download data export"}
            </Button>
            <p
              role="status"
              className={cn("text-sm text-muted-foreground", exportMessage && "mt-3")}
            >
              {exportMessage}
            </p>
            {exportError ? <InlineError className="mt-3">{exportError}</InlineError> : null}
          </div>

          <div className="mt-6 border-t border-error-border pt-6">
            <h3 className="text-base font-semibold text-error-foreground">Delete account</h3>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              This permanently removes your planner data. An active Stripe subscription is canceled
              before your account is deleted. Download a data export first if you want to keep a
              copy.
            </p>
            <Dialog
              open={deleteDialogOpen}
              onOpenChange={handleDeleteDialogOpenChange}
              dismissible={!deleting}
            >
              <DialogTrigger className={cn(buttonVariants({ variant: "destructive" }), "mt-5")}>
                <Trash2Icon />
                Delete my account
              </DialogTrigger>
              <DialogContent closeButtonDisabled={deleting}>
                <DialogHeader>
                  <DialogTitle>Delete your Uredan account?</DialogTitle>
                  <DialogDescription>
                    Your tasks and profile will be permanently removed. This cannot be undone.
                  </DialogDescription>
                </DialogHeader>
                {deleteError ? <InlineError>{deleteError}</InlineError> : null}
                <DialogFooter>
                  <DialogClose
                    disabled={deleting}
                    className={buttonVariants({ variant: "outline" })}
                  >
                    Keep account
                  </DialogClose>
                  <Button
                    type="button"
                    variant="destructive"
                    disabled={deleting}
                    onClick={() => void deleteAccount()}
                  >
                    {deleting ? "Deleting…" : "Delete permanently"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </section>
      ) : null}
    </>
  );
}
