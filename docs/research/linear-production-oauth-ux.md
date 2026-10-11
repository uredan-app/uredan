# Linear production OAuth setup impact — 2026-10-11

The accepted postdeployment validation sequence needs a separate production
OAuth app. The existing public manifest renderer rejects production origins,
so it cannot supply the reviewable production configuration. Add an explicit
production mode accepting only the pinned `https://app.uredan.com` origin and
its exact callback. Development/preview continue rejecting production hosts.
This prepares public configuration only; it creates no app, credential, grant,
deployment or enabled cohort.

The existing manifest CLI and Linear administration handoff are the insertion
point. Revalidate the accepted
[isolated setup pattern](./linear-integration-ux.md#isolated-oauth-application-setup-impact-2026-10-10)
against the current renderer/tests and the
[postdeployment sequence](./linear-production-validation-2026-10-11.md).
Revalidate the [official manifest documentation](https://linear.app/developers/oauth-app-manifests)
and published schema on 2026-10-11: schema version 1.0.0, private/public
distribution, an authorization-code grant and an exact registered callback.
Use `Uredan Production Validation` as the distinct app name, the HTTPS Uredan
homepage, private distribution by default, no client-credentials grant and no
webhook block. Explicit public distribution remains a separate administrator
choice needed for installation across workspaces; it grants no Uredan rollout
authority. Do not put credentials, scopes, owner IDs or callbacks for another
environment into the public artifact.

Choose a strict production mode over manually editing the development output,
loosening its origin guard, reusing localhost credentials or adding an automatic
app-creation command. Unknown options, noncanonical/path/query/credential-bearing
origins, HTTP/localhost/preview/marketing origins and extra redirects reject
without echoing inputs. Output remains a newly created file, with no overwrite.

This is the accepted account-administration pattern, with no user-facing product
control, primitive, navigation, modal, task mutation or ordinary planning step.
Brand/UI guides, tokens, assets and existing Settings/consent/source/review states
remain appropriate. Keyboard/touch/375 px/focus, loading/empty/error/read-only,
offline and reduced motion do not change because this helper emits configuration
without interacting with the product. Cancelling Linear's form creates no app;
creating an app and individual production consent remain distinct explicit
actions. Both runtime gates stay default-off; rollout rollback preserves existing
tasks, links and recovery receipts.

Verify exact production output and matching setup URL/CLI, all adversarial origin
and additional-option denials, unchanged development/preview output and file
overwrite protection. Validate the generated manifest against the current official
schema, run root/environment/MCP/boundary/schema checks and builds, then protected
CI. An identified synthetic Uredan owner, a production-only secret/keyring store,
app creation/individual consent and exact deployed smoke remain external setup
and validation prerequisites. No second identity is claimed by this preparation.

All 68 helper cases and 313 root script cases pass. The generated private
production JSON validates against the current official draft-2020-12 schema,
and the matching setup URL decodes to exactly that public configuration. Root
package checks reuse the unchanged tested suites, including 2,478 app cases
after rebasing onto the protected confirmation UI merge. The fresh database
check verifies the same 55 expand-only migrations/schema; builds pass with
unchanged caches. No live app, grant, credential, provider resource or runtime
gate was created or changed by these checks.
