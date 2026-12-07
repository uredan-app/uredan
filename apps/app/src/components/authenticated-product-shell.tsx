"use client";

import { useDesktopBraindumpCollapsed } from "@/lib/desktop-braindump-visibility";
import { Logo, resolveThemeLogoAppearance } from "@uredan/brand";
import {
  BraindumpToggle,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  buttonVariants,
  cn
} from "@uredan/ui";
import {
  CalendarDaysIcon,
  InboxIcon,
  ListTodoIcon,
  LogOutIcon,
  MessageSquareIcon,
  PlusIcon,
  SettingsIcon
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { createPortal } from "react-dom";

import { PlannerTabReplicaContext } from "@/hooks/use-planner-tab-replica";
import { plannerTabReplicas } from "@/lib/planner-replica";
import { openUierFeedback } from "@/lib/uier-feedback";

import { useThemeRuntime } from "./theme-runtime";

export const AUTHENTICATED_PRODUCT_IDENTITY_ID = "uredan-authenticated-product-identity";
const PRODUCT_SHELL_CENTER_ID = "uredan-product-shell-center";
const PRODUCT_SHELL_ACTIONS_ID = "uredan-product-shell-actions";

type MobilePlannerView = "braindump" | "planner";

type ProductShellQuickAddAction = {
  pathname: string;
  disabled: boolean;
  expanded: boolean;
  shortcutReady: boolean;
  activate(trigger: HTMLButtonElement): void;
};

type ProductShellAccountAction = {
  pathname: string;
  name: string | null;
  email: string;
  openSettings(): void;
  signOut(): void;
};

export type ProductShellQuickAddRegistration = Pick<
  ProductShellQuickAddAction,
  "disabled" | "expanded" | "shortcutReady"
> & {
  enabled?: boolean;
  onActivate(trigger: HTMLButtonElement): void;
};

export type ProductShellAccountRegistration = Pick<ProductShellAccountAction, "name" | "email"> & {
  onOpenSettings(): void;
  onSignOut(): void;
};

type AuthenticatedProductShellValue = {
  braindumpCollapsed: boolean;
  setBraindumpCollapsed(value: boolean): void;
  focusBraindumpToggle(): void;
  mobilePlannerView: MobilePlannerView;
  initializeMobilePlannerView(value: MobilePlannerView): void;
  setMobilePlannerView(value: MobilePlannerView): void;
  setMobileNavigationHidden(value: boolean): void;
  registerQuickAddAction(value: ProductShellQuickAddAction): void;
  registerAccountAction(value: ProductShellAccountAction): void;
};

const AuthenticatedProductShellContext = createContext<AuthenticatedProductShellValue | null>(null);

function isAuthenticatedShellPath(pathname: string): boolean {
  return (
    pathname === "/planner" || pathname.startsWith("/tasks") || pathname.startsWith("/settings")
  );
}

function ProductShellPortal({ children, targetId }: { children: ReactNode; targetId: string }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const resolveTarget = () => {
      const nextTarget = document.getElementById(targetId);
      if (!nextTarget) return false;
      setTarget(nextTarget);
      return true;
    };
    if (resolveTarget()) return;
    const observer = new MutationObserver(() => {
      if (resolveTarget()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [targetId]);

  return target
    ? createPortal(
        <div data-product-shell-portal-content className="contents">
          {children}
        </div>,
        target
      )
    : null;
}

export function ProductShellCenter({ children }: { children: ReactNode }) {
  return <ProductShellPortal targetId={PRODUCT_SHELL_CENTER_ID}>{children}</ProductShellPortal>;
}

export function ProductShellActions({ children }: { children: ReactNode }) {
  return <ProductShellPortal targetId={PRODUCT_SHELL_ACTIONS_ID}>{children}</ProductShellPortal>;
}

export function useAuthenticatedProductShell(): AuthenticatedProductShellValue {
  const value = useContext(AuthenticatedProductShellContext);
  if (!value) throw new Error("Authenticated product shell is unavailable.");
  return value;
}

export function useProductShellQuickAdd({
  enabled = true,
  disabled,
  expanded,
  shortcutReady,
  onActivate
}: ProductShellQuickAddRegistration): void {
  const { registerQuickAddAction } = useAuthenticatedProductShell();
  const pathname = usePathname();
  const registrationRef = useRef<ProductShellQuickAddRegistration>({
    enabled,
    disabled,
    expanded,
    shortcutReady,
    onActivate
  });
  registrationRef.current = { enabled, disabled, expanded, shortcutReady, onActivate };

  useLayoutEffect(() => {
    if (!enabled) return;
    registerQuickAddAction({
      pathname,
      disabled,
      expanded,
      shortcutReady,
      activate: (trigger) => registrationRef.current.onActivate(trigger)
    });
  }, [disabled, enabled, expanded, pathname, registerQuickAddAction, shortcutReady]);
}

export function useProductShellAccount({
  name,
  email,
  onOpenSettings,
  onSignOut
}: ProductShellAccountRegistration): void {
  const { registerAccountAction } = useAuthenticatedProductShell();
  const pathname = usePathname();
  const registrationRef = useRef<ProductShellAccountRegistration>({
    name,
    email,
    onOpenSettings,
    onSignOut
  });
  registrationRef.current = { name, email, onOpenSettings, onSignOut };

  useLayoutEffect(() => {
    registerAccountAction({
      pathname,
      name,
      email,
      openSettings: () => registrationRef.current.onOpenSettings(),
      signOut: () => registrationRef.current.onSignOut()
    });
  }, [email, name, pathname, registerAccountAction]);
}

function accountInitials(name: string | null, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "U";
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function ProductPathObserver({ onPathname }: { onPathname(pathname: string): void }) {
  const pathname = usePathname();

  useLayoutEffect(() => {
    onPathname(pathname);
  }, [onPathname, pathname]);

  return null;
}

export function AuthenticatedProductShell({ children }: { children: ReactNode }) {
  const [pathname, setPathname] = useState("");
  const { appearance, phase } = useThemeRuntime();
  const logoAppearance = resolveThemeLogoAppearance(appearance.visualTheme, phase);
  const authenticatedShellPath = isAuthenticatedShellPath(pathname);
  const settingsPath = pathname.startsWith("/settings");
  const tasksPath = pathname.startsWith("/tasks");
  const [braindumpCollapsed, setBraindumpCollapsed] = useDesktopBraindumpCollapsed();
  const [mobilePlannerView, setMobilePlannerViewValue] = useState<MobilePlannerView>("planner");
  const mobilePlannerViewTouchedRef = useRef(false);
  const [mobileNavigationHidden, setMobileNavigationHidden] = useState(false);
  const [quickAddAction, setQuickAddAction] = useState<ProductShellQuickAddAction | null>(null);
  const [accountAction, setAccountAction] = useState<ProductShellAccountAction | null>(null);
  const braindumpToggleRef = useRef<HTMLButtonElement>(null);
  const feedbackRequestedRef = useRef(false);
  const focusBraindumpToggle = useCallback(
    () => requestAnimationFrame(() => braindumpToggleRef.current?.focus()),
    []
  );
  const setMobilePlannerView = useCallback((value: MobilePlannerView) => {
    mobilePlannerViewTouchedRef.current = true;
    setMobilePlannerViewValue(value);
  }, []);
  const initializeMobilePlannerView = useCallback((value: MobilePlannerView) => {
    if (mobilePlannerViewTouchedRef.current) {
      mobilePlannerViewTouchedRef.current = false;
      return;
    }
    setMobilePlannerViewValue(value);
  }, []);
  const registerQuickAddAction = useCallback((value: ProductShellQuickAddAction) => {
    setQuickAddAction(value);
  }, []);
  const registerAccountAction = useCallback((value: ProductShellAccountAction) => {
    setAccountAction(value);
  }, []);
  const context = useMemo<AuthenticatedProductShellValue>(
    () => ({
      braindumpCollapsed,
      setBraindumpCollapsed,
      focusBraindumpToggle,
      mobilePlannerView,
      initializeMobilePlannerView,
      setMobilePlannerView,
      setMobileNavigationHidden,
      registerQuickAddAction,
      registerAccountAction
    }),
    [
      braindumpCollapsed,
      focusBraindumpToggle,
      initializeMobilePlannerView,
      mobilePlannerView,
      registerAccountAction,
      registerQuickAddAction,
      setBraindumpCollapsed,
      setMobilePlannerView
    ]
  );
  const activeMobileDestination = settingsPath ? null : tasksPath ? "tasks" : mobilePlannerView;
  const quickAddActionCurrent = quickAddAction?.pathname === pathname;
  const accountActionCurrent = accountAction?.pathname === pathname;

  return (
    <AuthenticatedProductShellContext.Provider value={context}>
      <Suspense fallback={null}>
        <ProductPathObserver onPathname={setPathname} />
      </Suspense>

      {authenticatedShellPath ? (
        <header
          data-authenticated-product-shell
          className="sticky top-0 z-40 border-b border-border bg-background/80 pt-[env(safe-area-inset-top)] backdrop-blur-xl"
        >
          <div className="relative flex h-12 items-center gap-2 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:gap-1 sm:pl-[max(1.25rem,env(safe-area-inset-left))] sm:pr-[max(1.25rem,env(safe-area-inset-right))]">
            <span
              id={AUTHENTICATED_PRODUCT_IDENTITY_ID}
              data-alpha-notice-focus-target
              tabIndex={-1}
              className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <Link
                href="/planner"
                className="grid size-11 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-8"
              >
                <Logo appearance={logoAppearance} size={28} title="Uredan" />
              </Link>
              {settingsPath ? (
                <Link
                  href="/planner?view=braindump"
                  aria-label="Open Braindump"
                  title="Open Braindump"
                  className={cn(
                    buttonVariants({ variant: "ghost", size: "icon-sm" }),
                    "hidden shrink-0 md:inline-flex"
                  )}
                >
                  <span
                    data-braindump-toggle-icon
                    className="grid size-8 shrink-0 place-items-center rounded-md"
                    aria-hidden="true"
                  >
                    <InboxIcon className="!size-4" />
                  </span>
                </Link>
              ) : (
                <BraindumpToggle
                  ref={braindumpToggleRef}
                  expanded={!braindumpCollapsed}
                  panelId={tasksPath ? "tasks-desktop-braindump" : "planner-desktop-braindump"}
                  className="hidden md:inline-flex"
                  onClick={() => setBraindumpCollapsed(!braindumpCollapsed)}
                />
              )}
            </span>

            <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
              <Link
                href="/planner"
                aria-current={!tasksPath && !settingsPath ? "page" : undefined}
                className={buttonVariants({
                  variant: tasksPath || settingsPath ? "ghost" : "secondary",
                  size: "sm"
                })}
              >
                <CalendarDaysIcon aria-hidden="true" />
                Planner
              </Link>
              <Link
                href="/tasks/today"
                aria-current={tasksPath ? "page" : undefined}
                className={buttonVariants({
                  variant: tasksPath ? "secondary" : "ghost",
                  size: "sm"
                })}
              >
                <ListTodoIcon aria-hidden="true" />
                Tasks
              </Link>
            </nav>

            <div
              id={PRODUCT_SHELL_CENTER_ID}
              className="ml-auto flex min-w-0 flex-none items-center justify-end gap-1 md:ml-0 md:flex-1 md:justify-center lg:absolute lg:left-1/2 lg:flex-none lg:-translate-x-1/2"
            />
            <div className="flex shrink-0 items-center gap-3 md:ml-auto">
              <div id={PRODUCT_SHELL_ACTIONS_ID} className="contents" />
              {quickAddAction ? (
                <Button
                  data-product-shell-new-task-trigger
                  data-quick-add-trigger
                  data-task-library-add-control={tasksPath ? "true" : undefined}
                  data-quick-add-shortcut-ready={quickAddAction.shortcutReady ? "true" : "false"}
                  type="button"
                  size="sm"
                  disabled={!quickAddActionCurrent || quickAddAction.disabled}
                  aria-expanded={quickAddAction.expanded}
                  aria-keyshortcuts="Q"
                  className="hidden sm:inline-flex"
                  onClick={(event) => {
                    if (quickAddActionCurrent) quickAddAction.activate(event.currentTarget);
                  }}
                >
                  <PlusIcon aria-hidden="true" />
                  New task
                  <span className="text-[0.625rem] opacity-70">Q</span>
                </Button>
              ) : null}
              {accountAction ? (
                <DropdownMenu
                  onOpenChangeComplete={(open) => {
                    if (!open && feedbackRequestedRef.current) {
                      feedbackRequestedRef.current = false;
                      openUierFeedback();
                    }
                  }}
                >
                  <DropdownMenuTrigger
                    data-product-shell-account-trigger
                    disabled={!accountActionCurrent}
                    className="grid size-11 place-content-center rounded-full border border-border bg-muted text-xs font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:size-8"
                    aria-label={`Open account menu for ${accountInitials(accountAction.name, accountAction.email)}, ${accountAction.email}`}
                  >
                    <span aria-hidden="true">
                      {accountInitials(accountAction.name, accountAction.email)}
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuLabel>
                      <span className="block max-w-52 truncate text-foreground">
                        {accountAction.name || "Your account"}
                      </span>
                      <span className="block max-w-52 truncate font-normal">
                        {accountAction.email}
                      </span>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={accountAction.openSettings}>
                      <SettingsIcon />
                      Settings
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => {
                        feedbackRequestedRef.current = true;
                      }}
                    >
                      <MessageSquareIcon />
                      Give feedback
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={accountAction.signOut}>
                      <LogOutIcon />
                      Sign out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </div>
        </header>
      ) : null}

      {/* One replica per tab (LF-30): product routes share this tab's replica registry. */}
      <PlannerTabReplicaContext.Provider value={plannerTabReplicas}>
        {children}
      </PlannerTabReplicaContext.Provider>

      {authenticatedShellPath && !mobileNavigationHidden ? (
        <nav
          aria-label="Mobile navigation"
          data-authenticated-mobile-navigation
          className="fixed bottom-[var(--uredan-mobile-navigation-offset)] left-[max(1rem,env(safe-area-inset-left))] right-[max(1rem,env(safe-area-inset-right))] z-50 mx-auto grid h-[var(--uredan-mobile-navigation-height)] w-auto max-w-sm grid-cols-3 rounded-full border border-border bg-background/80 p-1 shadow-lg backdrop-blur-xl md:hidden"
        >
          {tasksPath || settingsPath ? (
            <Link
              href="/planner?view=braindump"
              onClick={() => setMobilePlannerView("braindump")}
              className="relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[0.6875rem] font-medium leading-none text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <InboxIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Braindump</span>
            </Link>
          ) : (
            <button
              type="button"
              aria-current={activeMobileDestination === "braindump" ? "page" : undefined}
              onClick={() => setMobilePlannerView("braindump")}
              className={cn(
                "relative flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[0.6875rem] font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                activeMobileDestination === "braindump"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              )}
            >
              <InboxIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Braindump</span>
            </button>
          )}

          {tasksPath || settingsPath ? (
            <Link
              href="/planner"
              onClick={() => setMobilePlannerView("planner")}
              className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[0.6875rem] font-medium leading-none text-muted-foreground outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
            >
              <CalendarDaysIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Planner</span>
            </Link>
          ) : (
            <button
              type="button"
              aria-current={activeMobileDestination === "planner" ? "page" : undefined}
              onClick={() => setMobilePlannerView("planner")}
              className={cn(
                "flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[0.6875rem] font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                activeMobileDestination === "planner"
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              )}
            >
              <CalendarDaysIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Planner</span>
            </button>
          )}

          <Link
            href="/tasks/today"
            aria-current={activeMobileDestination === "tasks" ? "page" : undefined}
            className={cn(
              "flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-[0.6875rem] font-medium leading-none outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
              activeMobileDestination === "tasks"
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
            )}
          >
            <ListTodoIcon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Tasks</span>
          </Link>
        </nav>
      ) : null}
    </AuthenticatedProductShellContext.Provider>
  );
}
