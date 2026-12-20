# Browser chrome and PWA UX impact

Status: MVP foundation

Last updated: 2026-11-07

## User outcome and frequency

Every app and website visit should feel visually continuous with mobile browser
chrome while controls remain clear of cutouts and home indicators. A user may
install the authenticated planner once and then launch it like an app. Success
means the normal online journey is unchanged, the installed launch opens the
planner, and a device that has completed one online bootstrap can reopen and
edit its saved Planner or Tasks without a connection. Browser reminders remain
an explicit opt-in and use privacy-safe generic push copy.

## Existing journey and regression surface

The standard journey remains website → sign in → planner. Installation is
provided by the browser or operating system; Uredan adds no recurring prompt,
modal, navigation item, or confirmation. The online step-count delta is zero.

The adjacent regression surface is:

- website navigation, legal pages, sticky header, and footer at device edges;
- sign-in, planner, settings, dialogs, floating actions, and bottom navigation;
- Chromium and WebKit layouts from 375 px mobile through 1440 px desktop;
- auth redirects, entitlement read-only behavior, task mutation authority, and
  service-worker updates.

Task creation, editing, movement, focus restoration, billing, and account
deletion retain their existing interactions and server authority. Offline task
durability and synchronization follow
[ADR 0010](./adr/0010-offline-first-task-sync.md). Web Push adds only the
explicit notification setting, permission states, generic delivery, and
owner-scoped task opening described in ADR 0014.

## Current pattern evidence

Reviewed on 2026-07-28:

- The existing Uredan planner already used `viewport-fit=cover` and bottom
  safe-area spacing, so extending that contract to all app surfaces and the
  website is a narrow continuation rather than a new workflow.
- The
  [Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps)
  documents App Router manifests, service-worker registration, HTTPS
  installation, and no-store worker delivery.
- [Chrome installability guidance](https://developer.chrome.com/docs/lighthouse/pwa/installable-manifest)
  calls for a name, start URL, standalone-capable display mode, and 192 px and
  512 px icons.
- Apple’s
  [Safari edge-to-edge guidance](https://developer.apple.com/videos/play/wwdc2021/10029/)
  uses `viewport-fit=cover` with safe-area insets so backgrounds may extend
  while content remains reachable.

The built product was available locally with deterministic mock auth and
billing. It was inspected in Chromium at 375 px and exercised through the
repository’s Chromium/WebKit viewport suite; no external account was needed.

## Options and rejected alternatives

1. Theme metadata only was rejected because it would not protect controls in
   landscape or standalone safe areas and would not make the app installable.
2. Caching authenticated planner HTML or API responses was rejected because it
   would place stale, cross-account customer data in Cache Storage without
   durable replay or conflict handling. ADR 0010 instead uses a data-free shell
   plus a user-partitioned IndexedDB replica.
3. Making the marketing website a second installable product was rejected
   because it would create duplicate Uredan app identities and the wrong launch
   destination.
4. A standalone app manifest, generic recovery page, and data-free planner
   shell were chosen as the privacy-safe packaging layer. The planner shell
   opens only a previously validated local replica.
5. Push payloads containing task titles or notes were rejected. Generic
   reminder copy plus an owner-scoped destination keeps task content out of
   platform notification services.

## Recommended integration and before/after steps

Before: users open the website or planner in a browser; mobile browser chrome
uses incomplete page metadata and only the planner’s bottom controls account
for a safe area.

After: the same online steps render edge-to-edge with safe content insets. An
optional browser-owned install action launches `/planner` in standalone mode.
If that navigation cannot reach the network, the worker opens a cached,
data-free planner shell. The shell hydrates a known user's tasks and durable
outbox from IndexedDB; a device without a completed online bootstrap receives
an explicit recovery explanation.
When the user explicitly enables browser reminders, Settings requests
permission and registers that browser without changing the planner flow.

## State, responsive, accessibility, and data contract

- Desktop, mobile, portrait, landscape, browser, and standalone backgrounds
  fill the viewport; interactive content uses all four safe-area insets.
- Installation adds no Uredan-owned focus transition, keyboard command, touch
  target, animation, loading state, or destructive action.
- Generic offline recovery has a named heading, readable copy, one standard
  link, safe-area padding, and no motion.
- Planner and Tasks navigations remain network-first, then fall back to their
  cached data-free shells. APIs, authenticated HTML, auth state, billing
  records, and customer content are never stored in service-worker caches.
- Task records and the semantic outbox live in owner-partitioned IndexedDB.
  An exact owner-and-login activation marker controls which completed
  bootstrap the offline shell may open; sign-out clears it atomically with the
  product partition and leaves a data-free cross-tab fence. Server responses
  remain authoritative, while offline mutations are marked as saved on this
  device until acknowledged.
- Notification settings distinguish unsupported, permission denied,
  notifications off, registering, enabled, and read-only states. Setting a
  reminder never triggers a permission prompt.
- Push payloads contain generic reminder copy and a privacy-minimal,
  owner-scoped task destination; they never contain task titles or notes.

## Verification plan

Each check names the test that performs it today:

- `apps/app/src/app/manifest.test.ts` asserts the manifest metadata and the
  real PNG dimensions of every manifest and Apple icon.
- `apps/app/e2e/layout.spec.ts`, "app exposes an installable manifest and a
  private offline planner shell" (Chromium 375 px reference), asserts:
  - manifest and icon routes, the Apple metadata links, and the worker headers;
  - worker activation and control;
  - the cold offline Planner with live appearance mirrors and offline capture
    surviving reload;
  - the generic offline page;
  - that Cache Storage holds only data-free documents and static assets.
- The tests listed under the 2026-11-07 extension's verification plan below
  cover worker updates, cold offline Tasks, and the navigation timeout.
- `layout.spec.ts` safe-area tests ("mobile planner opts into and clears the
  device safe area" and "mobile website extends its canvas while keeping
  content in the safe area") emulate device insets.
- `layout.spec.ts` overflow tests ("planner contains mobile overflow and uses
  full-page desktop scrolling" and "website contains page-level overflow at
  every supported viewport") run at 375, 768, 1280, and 1440 px in Chromium
  and WebKit.
- `layout.spec.ts`, "app publishes the runtime brand favicon to browser
  tabs", covers the runtime tab icon.
- Prior-online gating, account isolation, reconnect idempotency, and storage
  failure are covered by the `apps/app/src/lib/planner-replica-*.test.ts`
  suites.
- The sign-out pending-work warning is covered by `offline-sign-out.test.ts`
  and `offline-quick-add-store.test.ts`.
- Root gates: build the app, website, and Storybook, and run formatting,
  architecture, lint, type, and unit checks.

Not automated: the mobile software keyboard with offline Quick Add, and
installation and launch on physical iOS and Android devices.

## Local-first durability and update extension (2026-11-07)

This narrow extension implements backlog items LF-04, LF-27, LF-34, LF-35,
LF-36, and LF-42. It extends the accepted offline shell, recovery notice, and
replica contracts; it adds no destination, navigation item, modal, standard-flow
step, or new notification surface.

### User outcome and frequency

- **Durable local work (LF-04).** Work saved on a device stays there until it
  syncs, even when the browser is under storage pressure or the site is not
  visited for a while. Every replica session is affected; the user sees
  something only when storage fails or unsynced work becomes old.
- **Cold offline Tasks (LF-27).** A device that bootstrapped once can open
  `/tasks/*`, including a reminder notification's `/tasks/reminder/<id>`
  target, without a connection. This happens whenever Tasks or a reminder is
  opened offline.
- **Deploys reach open tabs (LF-34).** After a deploy, open tabs and the cached
  offline shells move to the new build without losing local work. This happens
  on every deploy, so it must not interrupt.
- **No hung launches (LF-35).** A connection that reports online but carries
  no traffic opens the saved Planner or Tasks after a few seconds instead of a
  blank, loading window. This happens on captive portals, weak cellular data,
  and stalled servers.
- **Tabs on different versions (LF-36).** An old tab and a new tab on the same
  device no longer force each other into repeated full re-downloads, and an
  old tab asks for a reload instead of writing data it does not understand.

### Existing journey and regression surface

Traced on 2026-11-07 in `apps/app/public/sw.js`, `pwa-registration.tsx`,
`offline-planner.tsx`, `offline-tasks.tsx`, the `planner-replica` modules,
`planner-sync-notice.tsx`, and `apps/app/e2e/layout.spec.ts`:

- The worker cache was a constant `uredan-offline-v3`. Deploys did not install a
  new worker unless `sw.js` bytes changed. Every online `/planner` navigation
  downloaded the offline documents and their assets again with
  `cache: "reload"`, and old `/_next/static` entries were never pruned.
- Offline navigation to `/tasks/*` fell back to the generic `/offline` page.
  `OfflineTasks` existed but was not mounted by any route.
- Navigations had no timeout.
- No code called `navigator.storage.persist()` or `estimate()`. Replica write
  failures surfaced the raw browser error text. `snapshot.storageError` was
  reset to `null` on every refresh.
- Dexie's default `versionchange` handler closed and silently reopened the
  database. A tab running older code reset a newer `taskProjectionVersion`,
  and the newer tab then reset it again.

The regression surface is the online Planner and Tasks startup, the cold
offline Planner shell, the generic offline page, offline Quick Add, the
existing recovery notice, the sign-out pending-work check, reminders that open
`/tasks/reminder/<id>`, and the cache-privacy audit.

### Current pattern evidence

Reviewed on 2026-11-07. Live competitor UIs were not available inside the
sandbox, so this review uses primary documentation and open-source
configuration:

- Chrome's Workbox guide,
  [Handling service worker updates with immediacy](https://developer.chrome.com/docs/workbox/handling-service-worker-updates),
  recommends offering a reload when HTML is precached, because new HTML is not
  seen until the new worker controls the page.
- The [vite-plugin-pwa auto-update guide](https://vite-pwa-org.netlify.app/guide/auto-update)
  reloads open tabs automatically. It warns that this can lose unsaved form
  data, and recommends a prompt for form-heavy apps.
- Excalidraw, a local-first PWA editor, uses that automatic mode
  (`registerType: "autoUpdate"` in
  [`excalidraw-app/vite.config.mts`](https://github.com/excalidraw/excalidraw/blob/master/excalidraw-app/vite.config.mts))
  and shows no update prompt. Its scene is persisted locally first.
- The Next.js `deploymentId` documentation (bundled with Next 16.4 in
  `node_modules/next/dist/docs/`) performs a hard navigation when a client and
  server deployment disagree. Vercel
  [Skew Protection](https://vercel.com/docs/skew-protection) routes requests
  that carry the old deployment ID to that deployment, with a default maximum
  age of one day.
- web.dev's [persistent storage guide](https://web.dev/persistent-storage)
  says Firefox asks the user with a permission prompt, while Chromium decides
  without one. It advises against requesting persistence on page load.
- WebKit's [storage policy update](https://webkit.org/blog/14403/updates-to-storage-policy/)
  says WebKit grants `persist()` using heuristics such as running as a Home
  Screen web app, that origins are best-effort by default, and that
  `QuotaExceededError` must be handled. WebKit's
  [2020 tracking-prevention post](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)
  introduced the 7-day cap on script-writable storage in Safari. Home Screen
  web apps keep their own day counter.

### Options and rejected alternatives

1. **An update prompt ("New version available · Reload").** Rejected. Every
   deploy would add a toast to every open tab, and ADR 0025 keeps healthy
   states silent. Users who dismiss it keep running stale code, which is the
   LF-01 failure mode.
2. **Immediate automatic reload.** Rejected because it can discard text being
   typed, an open dialog, or a drag in progress.
3. **Apply-when-idle reload (chosen).** The new worker activates at once. A tab
   whose code is older than the active worker reloads itself only when it is
   idle: either hidden, or visible with no input for 60 seconds, and in both
   cases with no focused editable field and no open modal dialog. Base UI
   Dialog, Sheet, Drawer, and `role="alertdialog"` content render without
   `aria-modal`, so the guard treats their open `role="dialog"` and
   `role="alertdialog"` popups as modal. Popovers do not block the reload,
   because hover popovers such as a day's progress breakdown can stay open
   indefinitely. Committed work is safe because the outbox lives in IndexedDB.
4. **Rename the worker file per build.** Rejected. A cached page could keep
   registering an old script URL. A query-stamped script URL
   (`/sw.js?build=<id>`) keeps one registration and one scope.
5. **Prompting for persistent storage from a button or setting.** Rejected for
   the MVP. It adds a control for a browser policy most users never need to
   understand. Persistence is requested only where no browser UI appears.
6. **A new durability banner.** Rejected. Storage failures use the existing
   unsafe-storage recovery notice through `snapshot.storageError`, and old
   unsynced changes use the same notice with a warning tone.
7. **Falling back to a cached shell for every route after a timeout.**
   Rejected. Settings, billing, and sign-in need live server state, so only the
   Planner and Tasks view routes use the timeout. Both shells stay fully
   offline while the browser is online. Reminder and import links keep the
   failure-only fallback, because the Tasks shell renders a view and would lose
   their context while the server may still answer.

### Recommended integration and before/after steps

- **Updates.** Before, nothing told an open tab that a deploy had happened.
  After, the page registers `/sw.js?build=<id>`, where the ID is the Vercel
  deployment ID (falling back to the commit SHA, then `local`). The worker
  names its cache `uredan-offline-v4-<id>`, precaches `/offline`,
  `/offline/planner`, `/offline/tasks`, and their assets at install, and keeps
  only the current and the previously active build cache. An open tab learns
  about a deploy in two ways: when another tab registers the new build, or from
  a throttled `HEAD /sw.js` check of the `X-Uredan-Build` header on focus,
  visibility, or `online`. It then applies the reload when idle. The standard
  flow gains no step.
- **Cold offline Tasks.** Before, `/tasks/*` showed "You're offline."
  After, it opens the saved Tasks view from the replica. Unknown views and
  `/tasks/reminder/<id>` open Today. The planner and tasks shells share the
  appearance mirror, the unavailable-state card, the offline lease, and
  reconnect handling.
- **Navigation timeout.** Before, a stalled connection kept the window blank.
  After four seconds without a response, `/planner*`, `/tasks`, and
  `/tasks/<view>` navigations open their cached shell.
  - `/tasks/reminder/<id>` and `/tasks/import` fall back to the shell only when
    the network fails.
  - If the late response then arrives, the worker tells the shell, which
    reloads to the live page when idle. That reload happens at most once every
    two minutes, and the worker skips the timeout for that path for two minutes
    so the retry can finish.
  - A response that arrives while the worker is still reading the cached shell
    wins over the shell.
  - A late failure or error response sends nothing. So while the browser
    reports online, the shell asks the worker to retry its page after 15 s,
    30 s, 1, 2, and 5 minutes, then three more times at 5 minutes. Each retry
    is bounded to 10 seconds. An OK or redirect answer starts the same idle
    reload and grace period. After the last retry, a manual reload or the
    `online` event is the way back.
- **Both shells stay offline while the browser is online.** A shell served
  after a timeout reads only this device, as the planner shell already did.
  - In `TasksClient`, `offlineRestore` forces the replica and Quick Add
    offline. The shell never drains or syncs, so a failed sync can never write
    `lastError` into the meta record that live tabs read.
  - Every server request in `TasksClient` except sign-out goes through one
    `serverFetch`. In the shell it fails before reaching the network, exactly
    as it does with no connection, so each caller keeps its offline behavior.
    Sign-out stays a direct request, because it must reach the server to end
    the session.
  - List writes now wait for a connection, as label and saved-view writes
    already did. Create, edit, reorder, nest, archive, restore, undo, and
    delete are disabled offline, and in the shell, with "Connect to the
    internet to change Lists."
  - Select all filtered and the desktop Braindump's Completed section use the
    replica offline. A server page would drop changes still waiting to sync.
  - Saved catalogs fill Lists and labels. A missing catalog is not reported,
    because it must not hide the saved tasks. A failed Braindump refresh while
    offline is also silent, because the replica already supplied it.
  - The shells request no server images. Attachment cards show only cached
    thumbnails through the shared `TaskCard` `offline` prop, and custom List
    and label icons fall back to their built-in icons. Task details skip the
    push-subscription check while offline. Planner's shell forces Quick Add
    offline too, so the same gates apply there.
  - A capture in the shell waits in the shared outbox. Any live tab uploads it
    with its own verified session.
  - Healthy states stay silent. Trash and Files, which have no device copy, say
    "Connect to load this view."
- **Session check before replica data.** Before this change, a shell appeared
  only after a network failure. A timeout now means the server may be
  reachable, so whenever a shell opens while the browser reports itself online,
  it first asks `GET /offline/session` who is signed in. The check is bounded to
  three seconds.
  - If the replica's owner is not the signed-in account, or there is no
    session, the shell goes to `/sign-in` without rendering replica data.
  - If the check fails or times out, the shell behaves as offline.
  - The route returns only the caller's own ID with `Cache-Control: no-store`,
    and the worker never caches it.
- **Storage durability.** After the first successful bootstrap, and whenever
  the outbox is not empty, the replica asks for persistent storage. Firefox
  shows a permission prompt for this, so Uredan asks there only when the
  permission is already granted. Write failures map to friendly messages, and
  the replica publishes them as `storageError`, which the existing notice
  renders.
- **Tabs on different versions.** A Dexie `versionchange` closes the
  connection without reopening it and asks for a reload. A tab whose code is
  older than the stored `taskProjectionVersion` neither resets nor writes it
  while a newer tab answers a cross-tab probe. Without a newer tab, for
  example after a rollback, the older code resets as before.

### State, responsive, accessibility, and data contract

- **Loading.** The tasks shell renders the existing Tasks skeleton until the
  replica opens. A pending worker update shows nothing.
- **Empty or unavailable.** A device without a completed bootstrap sees "Your
  saved tasks aren't available." with a Try again link, matching the planner
  shell.
- **Error and unsafe storage.** Quota, version-change, blocked-upgrade, and
  other storage failures use the existing recovery notice. Its copy names the
  cause and says that changes already saved on the device are kept.
  - Only a real `versionchange` or `VersionError` asks for a reload.
  - A transient closed connection or invalid state reports a generic storage
    failure, which clears after the next successful write or refresh.
- **Old unsynced work.** When the oldest queued change is more than three days
  old and storage is not persisted, the snapshot exposes `durabilityWarning`.
  - The Planner sync notice shows it as a persistent warning, "Changes waiting
    to sync", with the eviction guidance as its description. It offers Retry
    unless the device is offline.
  - The replica exposes the warning only after the persistence check resolves,
    so a device with persisted storage never sees it flash on load.
  - The notice announces each state once. It republishes only when tone, copy,
    or action changes. The message carries no count, so further offline edits
    stay quiet. A retry in flight keeps an error or warning on screen instead of
    dismissing it and announcing it again after every backoff attempt.
  - Conflicts, a required reload, a sync failure, and unsafe storage keep
    priority. A failing sync uses the warning as its description, because it
    explains why the failure matters.
  - The warning outranks the routine offline and optional-update notices. It
    clears once the old changes sync.
  - Tasks has no sync notice, so it gains no new surface for this warning.
- **Read-only and rollback.** Entitlement and lease rules are unchanged. The
  tasks shell enforces the same 30-day offline lease as the planner shell.
  Failed writes reject, so callers roll back optimistic UI as before.
- **Destructive.** None. Updates, pruning, and storage requests never delete
  IndexedDB records. Only service-worker caches for older builds are pruned.
- **Keyboard, touch, focus, and reduced motion.** No new controls. An idle
  reload never fires while focus is in an editable field or a modal dialog is
  open. It reloads only while the tab is hidden or after 60 seconds without
  input.
- **Responsive.** The tasks shell reuses the existing responsive Tasks client.
- **Privacy.** `estimate()` results are rounded to 64 KiB and kept in memory on
  the replica snapshot as `storageDiagnostics`, following ADR 0010's in-memory
  diagnostics rule. Caches still hold only the data-free documents and
  content-hashed assets.

### Verification plan

Automated coverage that exists in the repository:

- `apps/app/e2e/layout.spec.ts`, Chromium 375 px reference:
  - manifest, icons, worker headers including `X-Uredan-Build`, build-stamped
    registration, activation, and precache of `/offline`, `/offline/planner`,
    and `/offline/tasks`;
  - cold offline Planner with appearance mirrors, offline capture, reload, and
    the cache privacy audit;
  - cold offline Tasks and the reminder deep link;
  - a simulated new build: install, cache pruning to two builds, and an
    idle reload of the open tab;
  - a stalled navigation that opens the cached shell within the timeout;
  - a stalled navigation whose session check reports a revoked session, which
    goes to sign-in without showing replica data;
  - at 1280 px, a stalled Tasks navigation in a live replica session. The
    shell captures a task, selects all filtered tasks, opens the Completed
    Braindump, and finds List creation and the List actions offline. It makes
    no `/api` request and shows no error toast. The live Planner tab uploads
    the capture, and no tab records a sync error.
- `apps/app/e2e/planner/durability-warning.spec.ts`, Chromium 1280 px: an
  offline change aged past three days without persisted storage shows the
  warning, and it clears after the change syncs.
- Unit tests in `apps/app/src/lib`:
  - `service-worker.test.ts` runs the real worker in a harness, bundled in
    memory exactly as the build bundles `public/sw.js`. It covers the classic
    script format, that API, RSC, and authenticated page responses are never
    answered from or written to a cache, credential-free precaching, the
    planner timeout, the recovery message, a response that arrives
    during the shell lookup, the recovery grace period, the Tasks view timeout
    and failure fallbacks, failure-only reminder and import links, the bounded
    background probe and its path allowlist, deletion of a failed install's
    partial cache, and keeping the previously active build rather than the
    newest cache. With Background Sync switched off it has no `sync` handler;
    built with it on, it drains a queued change with one session check and no
    notification, asks the browser to retry when the server cannot be reached
    or a tab leads or syncs, keeps the fence, switched-session, and projection
    guards, and stays within its size budget with English zod messages only;
  - `planner-replica-background-drain.test.ts` and
    `planner-replica-sync-budget.test.ts`: every drain guard and outcome, and
    the sync budget stopping only between committed pages. The drain holds the
    sync lock and yields to a tab that starts leading, aborts a hung request or
    session check, stops once nothing is uploadable, and leaves a projection a
    newer tab upgraded mid-run alone;
  - `planner-replica-background-drain-race.test.ts`: a tab and the worker
    racing over one outbox. The worker's request times out after the server
    applied it, and the user edits in a tab meanwhile. Nothing is lost, the
    tab re-sends the batch, which the server answers as a duplicate, and each
    change applies once;
  - `planner-replica-background-drain-option.test.ts`: the `backgroundDrain`
    replica option, and that a tab without it still activates and migrates;
  - `use-planner-background-sync.test.tsx`: registering again on each stuck
    phase and on hide or unload with changes queued;
  - `background-sync.test.ts`: tag registration, which is off by default and
    never throws;
  - `planner-replica-durability.test.ts`: quota and storage-failure mapping,
    atomic rollback, transient-state recovery, `versionchange`, a blocked
    upgrade, the projection-version probe, stale-outbox warnings that wait for
    the persistence check, and persistence requests;
  - `storage-durability.test.ts`: the persistence policy and estimate rounding;
  - `offline-shell-session.test.ts`: the bounded session check;
  - `idle-reload.test.ts`: the idle predicate and its scheduling;
  - `idle-reload.dom.test.tsx`: the guard against the real `@uredan/ui`
    Dialog, alert dialog, Sheet, and Popover.
- `apps/app/src/app/offline/session/route.test.ts`: the session route returns
  only the caller's owner ID, uncached, or 401.
- `apps/app/src/components/tasks-client-replica.test.tsx`: a Tasks shell
  rendered while the browser is online shows the replica's tasks and keeps a
  capture local. List creation is offline, and Select all uses the replica. It
  sends no server read or sync request and records no sync error.
- `apps/app/src/components/planner-sync-notice.test.tsx`: where the durability
  warning ranks against conflicts, failures, required reloads, and routine
  notices.
- `apps/app/src/components/planner-sync-notice.dom.test.tsx`: the warning is
  announced once across offline edits, a failing sync keeps one notice through
  its retries, and success still clears it.
- `apps/app/src/components/offline-shell.dom.test.tsx`: the shell's bounded
  probe schedule, stopping once the worker reports the live page, and no probes
  while offline.
- Re-run document-overflow coverage at 375, 768, 1280, and 1440 px in Chromium
  and WebKit.
- Build the app, website, and Storybook; run formatting, architecture, lint,
  type, unit, and relevant browser gates.

Physical-device checks that automation cannot cover:

- Install the PWA on iOS and Android and confirm `persisted()` after the first
  bootstrap.
- Leave a non-installed Safari profile unused for longer than seven days and
  confirm the documented eviction risk.

## Manifest and packaging scope

The authenticated app at `apps/app` is the installable Uredan surface. The public
website at `apps/web` shares the edge-to-edge browser-chrome treatment but is
not presented as a separate installable product.

The app manifest defines:

- `/planner` as the launch URL and `/` as its navigation scope;
- standalone display with a deterministic light neutral splash background;
- fixed day-phase 192 px and 512 px general icons, matching 192 px and 512 px
  maskable icons, and a 180 px Apple touch icon;
- productivity categorization and English metadata.

The static manifest and checked-in icons do not derive color mode or phase from
the current user or build-machine clock. After runtime starts, the app applies
the validated saved appearance and resolves browser theme color to its current
neutral light or dark canvas. It also replaces the browser-tab favicon with the
selected theme's identity gradient. That runtime tab treatment does not alter
the deterministic manifest, install, Apple touch, splash, or social assets.

The manifest and icon set are intentionally suitable inputs for a later
Android Trusted Web Activity or native web-view wrapper. They are not an App
Store or Play Store package by themselves.

## Service-worker policy

The service worker is deliberately narrow:

- navigations remain network-first:
  - Planner (`/planner*`) and Tasks view (`/tasks`, `/tasks/<view>`)
    navigations fall back to their shell when the network fails or does not
    answer within four seconds;
  - Tasks reminder and import navigations fall back to the tasks shell only
    when the network fails;
  - a shell open while the browser reports online may ask the worker for a
    bounded, uncached probe of its own path, never of another route;
  - Every other navigation falls back to `/offline` only when the network
    fails;
- the static `/offline` explanation, the data-free `/offline/planner` and
  `/offline/tasks` shells, and their content-hashed Next.js assets are cached;
- those cached documents resolve live non-sensitive appearance mirror cookies
  at display time: all follow Light, Dark, or System, while the planner and
  tasks shells also restore their ambient theme and timezone-driven phase, so
  later changes do not freeze at the worker installation value;
- authenticated pages, API responses, task records, authentication state,
  billing records, and webhook data are never written to Cache Storage;
- task mutations are queued transactionally in the browser replica, not by
  request interception. Background Sync never queues anything: when it is
  switched on (see "Background Sync" below), it only uploads what the replica
  already queued;
- push events display only generic reminder copy and use a bounded
  delivery-key dedupe store;
- notification clicks open the current owner-scoped task view, where the
  server and local replica resolve the task's latest state. Offline, that view
  opens in the Tasks shell;
- the worker script is served with no-store headers and registered with
  `updateViaCache: "none"`.

### Build

The worker is a build output (ADR 0057, "Bundling"):

- Its source is `apps/app/src/service-worker/`.
  `apps/app/scripts/build-service-worker.mjs` bundles it with esbuild into one
  minified classic script, `apps/app/public/sw.js`, which is not tracked in
  Git. There is no published source map, as for Next.js client bundles.
- `scripts/vercel-build-app.mjs` runs that script before `next build`, so every
  production build and every `next start` used by Playwright serves the worker
  built from the same commit. `/sw.js?build=<id>` still versions it.
- The app's `dev` script (`apps/app/scripts/dev.mjs`) builds it before
  `next dev` starts and rebuilds it when any file it bundles changes, so
  `/sw.js` is current in development too. The page still registers the worker
  only in production builds. The rollout switch below is read once, so restart
  the dev server after changing it. A bare `next dev` does not build it.
- To serve it from a local `next start`, run `pnpm --filter @uredan/app build`,
  or `node apps/app/scripts/build-service-worker.mjs` before `next start`.
- `pnpm clean` removes it with the other build outputs.
- Unit tests bundle the same source in memory, so they test exactly what ships.
- Bundling changes no caching or push behavior.
- The build reads `PLANNER_BACKGROUND_SYNC_ENABLED` from
  `apps/app/src/lib/background-sync-config.ts` and inlines it. While it is off,
  the `sync` handler and the replica it loads are not in `sw.js` at all, so the
  worker stays the size it was (about 7 KB minified). Since the esbuild bundle
  is an ES-module build, its output starts with `"use strict"` and is not
  byte-identical to the hand-written worker it replaced.
- **Size with the switch on.** The drain brings Dexie, zod, and the replica's
  sync engine: 369 KiB minified and 106 KiB gzipped, within a budget of
  400 KiB and 115 KiB that `service-worker.test.ts` enforces. The build stubs
  zod's `locales/index.js` with English alone (`englishZodLocalesOnly`),
  because zod re-exports every locale as `z.locales`, which a bundle cannot
  tree-shake; that alone was 143 KiB. The bundled `import()` evaluates the
  drain only when the tag fires. A service worker cannot load it from a
  separate file instead: it refuses dynamic `import()`, and `importScripts()`
  fails for a script it did not fetch during installation.
- **Code the drain does not need.** Code that no drain path reaches stays out of
  the worker before the budget is raised again. Review's Retry rebuilders are
  one example: the drain builds its replica with `retryConflict: null`, and
  `service-worker.test.ts` asserts `conflict-retry.ts` is not bundled. On
  2026-12-12 that took the worker from 409,544 to 404,006 bytes minified, and
  from 117,405 to 115,787 bytes gzipped. Entity folds stay in the worker by
  design: the drain uploads without pulling, so it folds what it settles
  ([offline planner replica](./offline-planner-replica.md#entity-mutation-schemas-outside-the-background-sync-worker-track-b-b2-preparation)).

### Background Sync

ADR 0057 decision B2: on Chromium, queued Planner changes upload after
reconnection even when no tab is open. It ships behind
`PLANNER_BACKGROUND_SYNC_ENABLED`, which is off.

- **Registration.** `usePlannerBackgroundSync` registers the one-shot tag
  `uredan-outbox` (`apps/app/src/lib/background-sync.ts`) on every phase
  change while queued changes wait offline or after a failed sync, and
  whenever the page is hidden or unloaded with changes queued. A tag the
  browser fired while this tab was open is therefore registered again, and a
  repeat registration coalesces. Browsers without Background Sync, a worker
  that is not yet active, or a refused registration change nothing: the next
  open tab uploads the queue, as before.
- **Drain.** When the tag fires, the worker loads
  `planner-replica/background-drain.ts` and uploads through the replica's own
  sync engine. It needs no page: it reads the active owner and the stored
  session binding from the replica. It ends without a request or a write when:
  - nothing uploadable is queued, or no live session is active (signed out,
    mock); a queue of changes that all wait on a conflict ends as
    `needs-owner`;
  - the session-ending fence is set, the active session does not match the
    owner's record, or an activation is pending, failed, or cancelled;
  - the stored projection belongs to another build;
  - a tab holds or requests the sync leader lock (read with `locks.query()`),
    or holds the sync lock, because that tab uploads the queue itself;
  - Web Locks are unavailable.
- **Sync lock.** The drain takes the owner's sync lock with `ifAvailable` and
  holds it through the session check, the replica's `initialize()`, and the
  sync; its replica (`syncLockHeld`) does not request it again. A tab that
  opens meanwhile waits for it, and before each request the drain stops if a
  tab now leads. Every request aborts at the later of the 30-second deadline
  and 10 seconds after it started, and the session check after 10 seconds, so
  a hung request holds the lock for about 40 seconds at most.
- **Session check.** Before the replica opens, the worker posts the stored
  binding to `/api/sync/session` with the cookie, as a page activation does
  (the ADR 0057 amendment to ADR 0010's hard-load rule). A 401, 403, 409, or a
  different owner stops the drain without recording anything, so the next
  page verifies again and decides. A network failure, 408, 429, or 5xx asks
  the browser to retry. The drain's replica (`backgroundDrain`) trusts this
  check and does not activate the session again, so it never writes the
  activation marker a tab's new session could trip over. It never resets or
  creates stored state either: another build's projection, even one a tab
  upgraded during the check, ends the drain inside the write transaction.
- **Budget.** One drain sends at most five sync requests within 30 seconds,
  counted from the event, and only while a queued change is uploadable: it
  never pulls for its own sake, though it finishes an interrupted initial
  snapshot that a queued change waits behind. It stops only between committed
  pages, then asks the browser to fire the tag again; the next run resumes from
  the committed cursor.
- **Outcome.** A transient failure, a timed-out request, a spent budget, or a
  tab that leads rejects the event, so the browser fires it again later; every
  other stop resolves it. The worker never shows a notification, never
  uploads attachments, and uses no Periodic Background Sync.
- **Open tabs.** A worker has no `window`, so its replica opens no
  coordination channel. After it writes, the drain posts one "reread
  everything" message on the replica channel.
- **Rollback.** Turn the constant off. The next build has no `sync` handler,
  so a tag an earlier build registered fires into nothing and resolves.
- **Diagnostics.** None yet: there is no client telemetry endpoint, so drain
  outcomes are not reported.

#### Turning it on

Background Sync has no environment variable or deployment setting. The
constant is the switch, so turning it on is a code change and a production
deploy, made only with the owner's approval. Collect this evidence first:

1. **Automated, with the switch on.** On a branch that sets
   `PLANNER_BACKGROUND_SYNC_ENABLED = true` in
   `apps/app/src/lib/background-sync-config.ts`, run the root gates on Node 26.
   This is ADR 0057's gate (rollout step 3): the fence, owner-switch, and lock
   tests pass against the worker build. Check these in particular:
   - `service-worker.test.ts` and `service-worker-build.test.ts`: the built
     worker's guards and its size budget (400 KiB minified, 115 KiB gzipped);
   - the drain suites `planner-replica-background-drain*.test.ts` and
     `planner-replica-sync-budget.test.ts`;
   - `background-sync.test.ts` and `use-planner-background-sync.test.tsx`.
2. **Chromium end to end.** Mock auth has no live session, so a drain under
   mock auth ends before any request. The switch-on PR adds a Playwright
   Chromium check of what mock auth can show. A change queued offline
   registers `uredan-outbox` when the page hides. A dispatched sync event then
   resolves without a request.
3. **Manual upload on a live session.** Use a local production build with the
   switch on, against a separately provisioned synthetic database and Auth
   project (see [deployment](./deployment.md)), in Chromium. Start recording
   in DevTools under Application > Background services > Background sync;
   recording continues after DevTools closes. Record the result of each case
   in the switch-on PR:
   - **Upload.** Turn the network off, edit a task, close every Uredan tab, and
     turn the network on. The recording shows `uredan-outbox` dispatched and
     completed. The change is on the server before Uredan opens again, as seen
     from another device or an MCP client. The next tab opens with an empty
     queue.
   - **Session ended.** Queue a change and close the tabs. Before
     reconnecting, delete only the session cookie (Application > Cookies) and
     keep the site data. The session check fails, so the drain uploads nothing
     and records nothing. The next page goes to sign-in as usual, and the
     change is still queued.
   - **Tab open.** Reconnect with a Uredan tab open. That tab uploads the
     queue, and the drain does not.
   - **Other browsers.** Safari and Firefox behave as before, including the
     durability warning.

**The switch-on PR** changes only the constant, the Playwright check, and the
documents that say the switch is off: this file, the Background Sync section of
`offline-planner-replica.md`, and the "ships switched off" amendment in
`research/sync-freshness-and-background-drain-ux.md`. The worker grows from
about 7 KB to about 369 KiB minified (see "Size with the switch on").

**Watching it in production.** A drain's requests use the same routes and
headers as a tab's, so no record identifies a drain. After the deploy, compare
the existing sync records with the days before:

- `planner_sync_failed`, `planner_sync_deferred` (429), and
  `planner_sync_cursor_reset`;
- 409s from `/api/sync/session`.

Uploads may also arrive sooner after reconnects, with no page load before them.
To count drains directly, first add a request marker or client diagnostics in
their own PR, within the telemetry allowlist (ADR 0044).

**Rollback.**

1. Set the constant back to `false` and deploy.
2. The new build's pages never register the tag, and its worker has no `sync`
   handler.
3. Each browser switches to the new worker the next time it loads a Uredan
   page. Until then, its earlier worker can still run one drain for a tag
   registered earlier, under the same guards.
4. Queued changes stay in the outbox, and the next open tab uploads them.

Nothing needs cleaning up: the tag is one-shot, and the drain stores nothing
of its own.

This avoids stale or cross-account response caches and preserves the server as
the authority. IndexedDB ownership, conflicts, replay, entitlements, deletion,
and sign-out recovery are defined in
[ADR 0010](./adr/0010-offline-first-task-sync.md) and
`docs/research/offline-sync-ux.md`.

### Update behavior

Each build registers its worker as `/sw.js?build=<id>`:

- `<id>` is `VERCEL_DEPLOYMENT_ID`, else `VERCEL_GIT_COMMIT_SHA`, else
  `GITHUB_SHA`, else `local`. These are platform-provided values, not
  provisioned Uredan variables.
- The same value is inlined into the client bundle and returned in the
  `X-Uredan-Build` header of `/sw.js`.

A new script URL installs a new worker even when `sw.js` is byte-identical.
The worker then:

1. **Install:** precaches the three offline documents and their assets into
   `uredan-offline-v4-<id>` with `cache: "reload"`, then calls `skipWaiting()`.
   A failed precache discards the new worker, so the previous one keeps serving.
   It also deletes the partial cache, if this install created it.
2. **Activate:**
   - The previously active build is the build that clients ran when this worker
     installed. The install handler reads it from `registration.active`.
     - With `skipWaiting()`, the controller switches before the activate
       handler finishes. A newer worker can then terminate the older one
       before it records anything.
     - If the worker restarted between install and activate, it falls back to
       its data-free IndexedDB record (`uredan-service-worker`, key
       `activeBuild`).
   - It deletes `nunc-offline*` caches and every `uredan-offline*` cache except
     this build's and the previously active build's.
   - It records itself as the active build and claims open clients.
3. **Static assets:** serves `/_next/static` from any retained build cache
   first, so an older tab can still load chunks it precached. A miss goes to
   the network and is stored in the current build's cache.

On the page, `pwa-registration.tsx`:

- compares the controlling worker's build with its own after
  `controllerchange`, and when the server's `X-Uredan-Build` differs on focus,
  visibility, or `online` (at most every ten minutes, at most once per build);
- registers the server build when it differs, so the new worker installs;
- when the active worker's build is not the page's build, reloads the page only
  when idle.

Idle means either of these, and in both cases the browser is online, no
editable field has focus, and no modal dialog is open. Open Base UI dialog,
Sheet, Drawer, and alert-dialog popups count as modal; popovers do not:

- the document is hidden;
- the document is visible and has had no pointer, key, wheel, touch, or input
  activity for 60 seconds.

The page never clears IndexedDB. Committed outbox records survive the reload
and sync afterward.

Skew Protection evaluation: Uredan does not hard-code `deploymentId` in
`apps/app/next.config.ts`. With Vercel Skew Protection enabled on the
`uredan-app` project, Vercel injects `NEXT_DEPLOYMENT_ID` at build time, and
Next.js tags assets and navigations with that ID. A hard-coded value that
differs from the injected one fails the build. Without the project setting, a
deployment ID only adds reloads and does not route old assets. The worker build
stamp works with or without Skew Protection.
[Deployment](./deployment.md#service-worker-build-stamp-and-skew-protection)
records the recommended project setting.

## Storage durability

Uredan's offline promise depends on IndexedDB, which browsers treat as
best-effort storage by default:

- **Safari.** WebKit can delete all script-writable storage for a site after
  seven days of Safari use without user interaction with that site. A
  Home Screen web app keeps its own day counter, separate from Safari's.
  WebKit grants `persist()` based on heuristics such as running as a Home Screen
  web app.
- **Chromium.** Chromium grants or denies `persist()` without UI, using site
  engagement and installation.
- **Firefox.** Firefox asks the user with a permission prompt.

The replica therefore:

- requests persistent storage after the first successful bootstrap and while
  the outbox holds unsynced changes. It skips the call when storage is already
  persisted or the permission is denied. In Firefox, it calls only when the
  permission is already granted, so it never causes a prompt;
- records rounded `estimate()` usage and quota, and the persisted state, in
  the in-memory `storageDiagnostics` snapshot field;
- maps `QuotaExceededError`, version changes, blocked upgrades, and other
  IndexedDB write failures to the unsafe-storage state. Each write commits
  atomically, so a failed write never leaves a partial task or outbox record.
  Transient failures clear after the next successful write or refresh. Only a
  real `versionchange` or `VersionError` keeps asking for a reload;
- exposes `durabilityWarning` when the oldest queued change is more than three
  days old and storage is not persisted.

Installed PWAs are the most durable configuration. Users who rely on offline
work in Safari should add Uredan to the Home Screen or Dock and open it
regularly. The 30-day offline lease in
`apps/app/src/lib/planner-server.ts` limits how long a cached bootstrap may be
used. It does not guarantee that the browser keeps the data that long.

## Future store packaging checklist

Before shipping a native package:

1. Choose the packaging approach independently for Android and iOS.
2. Configure verified app/domain association and production deep links.
3. Register wrapper-specific Google OAuth redirect and callback contracts.
4. Validate cookie/session behavior in the selected embedded or standalone
   browser context.
5. Produce store artwork, screenshots, privacy disclosures, signing keys, and
   release tracks from the checked-in brand masters.
6. Review Apple and Google billing rules for the packaged distribution model;
   the existing Stripe web entitlement flow must not be assumed compliant in a
   store binary.
7. Exercise sign-in, trial, purchase, restore, account deletion, offline,
   update, and notification behavior on physical devices.

Web Push reminder support is an accepted extension under ADRs 0014 and 0025.
The service worker handles only privacy-safe generic reminder payloads, keeps a
bounded delivery-key dedupe store, and opens an owner-scoped current-task view.
Production uses the scheduled delivery mode; Preview exposes an isolated
authorized manual smoke because Vercel does not invoke Preview Cron Jobs.
Physical background delivery still requires the checks in `docs/deployment.md`.
Native share targets and generated store projects remain outside the MVP until
explicitly scoped. Background upload of queued task changes is scoped by ADR
0057 and ships switched off (see "Background Sync" above).
