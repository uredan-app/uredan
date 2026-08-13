/**
 * Browser-to-application adapter for canonical task capabilities.
 *
 * Route handlers use this module to construct an owner-scoped principal and
 * invoke @uredan/application. Persistence remains an implementation detail of
 * the adapter and is never selected by a route.
 */
export {
  canonicalDue,
  canonicalOrganization,
  canonicalPlacement,
  createBrowserTaskApplication,
  getReadableBrowserTaskApplication,
  nativePlacement,
  prepareBrowserTaskApplicationMutation,
  type BrowserTaskApplication,
  type BrowserTaskListPayload,
  type BrowserTaskPayload
} from "../task-application-server";
