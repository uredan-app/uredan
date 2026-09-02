export const gmailProviderIdV1 = "gmail" as const;
export const gmailProviderInstanceV1 = "gmail.google.com" as const;

/**
 * Exact scopes needed by a contextual Gmail invocation. `openid` is not an
 * operation scope: it belongs to the independently authorized connection
 * grant below.
 */
export const gmailAddOnCaptureScopesV1 = Object.freeze([
  "https://www.googleapis.com/auth/gmail.addons.execute",
  "https://www.googleapis.com/auth/gmail.addons.current.message.metadata",
  "https://www.googleapis.com/auth/userinfo.email"
] as const);

/**
 * Exact Apps Script runtime scopes accepted by ADR 0050. The temporary
 * current-message readonly grant is deliberately isolated from the persistent
 * Settings connection and from every Gmail API operation compiler.
 */
export const gmailAppsScriptCaptureScopesV1 = Object.freeze([
  "https://www.googleapis.com/auth/gmail.addons.execute",
  "https://www.googleapis.com/auth/gmail.addons.current.message.readonly",
  "https://www.googleapis.com/auth/script.external_request",
  "openid",
  "https://www.googleapis.com/auth/userinfo.email"
] as const);

/**
 * Settings OAuth also requests `openid` so a connection can be pinned to the
 * immutable Google subject instead of an email presentation label.
 */
export const gmailConnectionBaseScopesV1 = Object.freeze([
  "openid",
  ...gmailAddOnCaptureScopesV1
] as const);

export const gmailDraftScopeV1 = "https://www.googleapis.com/auth/gmail.compose" as const;

export const gmailExcludedScopesV1 = Object.freeze([
  "https://www.googleapis.com/auth/gmail.addons.current.message.action",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.metadata",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://mail.google.com/",
  "https://www.googleapis.com/auth/gmail.addons.current.action.compose"
] as const);

export const gmailCurrentMessageMetadataHeadersV1 = Object.freeze([
  "Subject",
  "Reply-To",
  "From",
  "Message-ID",
  "References"
] as const);

export const gmailCaptureProjectionFieldsV1 = Object.freeze([
  "account.subject",
  "account.label",
  "message.id",
  "thread.id",
  "task.title",
  "draft.reply_to",
  "draft.rfc_message_id",
  "draft.references",
  "source.external_url",
  "source.captured_at",
  "source.provider_version"
] as const);

export const gmailReviewedDraftFieldsV1 = Object.freeze([
  "draft.account",
  "draft.to",
  "draft.cc",
  "draft.bcc",
  "draft.subject",
  "draft.body",
  "draft.thread_association"
] as const);

export const gmailProviderOperationAllowlistV1 = Object.freeze([
  Object.freeze({
    id: "current_message_metadata_get" as const,
    method: "GET" as const,
    origin: "https://gmail.googleapis.com" as const,
    pathTemplate: "/gmail/v1/users/me/messages/{messageId}" as const,
    requiredScopes: gmailAddOnCaptureScopesV1
  }),
  Object.freeze({
    id: "draft_create" as const,
    method: "POST" as const,
    origin: "https://gmail.googleapis.com" as const,
    pathTemplate: "/gmail/v1/users/me/drafts" as const,
    requiredScopes: Object.freeze([gmailDraftScopeV1] as const)
  })
]);

export type GmailProviderOperationIdV1 = (typeof gmailProviderOperationAllowlistV1)[number]["id"];

export const gmailProviderContractErrorCodesV1 = [
  "invalid_configuration",
  "invalid_authorization",
  "invalid_event",
  "invalid_system_identity",
  "invalid_user_identity",
  "missing_scope",
  "unexpected_scope",
  "invalid_request",
  "invalid_response",
  "identity_mismatch",
  "limit_exceeded"
] as const;

export type GmailProviderContractErrorCodeV1 = (typeof gmailProviderContractErrorCodesV1)[number];

export class GmailProviderContractErrorV1 extends Error {
  constructor(readonly code: GmailProviderContractErrorCodeV1) {
    super("Gmail provider contract validation failed.");
    this.name = "GmailProviderContractErrorV1";
  }
}

export function gmailProviderContractFailV1(code: GmailProviderContractErrorCodeV1): never {
  throw new GmailProviderContractErrorV1(code);
}

export function containsUnsafeGmailTextCodePointV1(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

export function gmailProviderOperationV1(id: GmailProviderOperationIdV1) {
  const operation = gmailProviderOperationAllowlistV1.find((candidate) => candidate.id === id);
  if (!operation) return gmailProviderContractFailV1("invalid_request");
  return operation;
}
