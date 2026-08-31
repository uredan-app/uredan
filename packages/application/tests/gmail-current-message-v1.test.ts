import { describe, expect, it } from "vitest";

import {
  compileGmailCurrentMessageMetadataRequestV1,
  gmailCurrentMessageMetadataHeadersV1,
  type GmailProviderContractErrorV1,
  projectGmailCurrentMessageMetadataV1
} from "../src";

const currentMessage = {
  messageId: "18d0f00ba4",
  threadId: "18d0f00aa1",
  temporaryUserOAuthToken: "temporary-user-oauth-token",
  temporaryMessageAccessToken: "temporary-current-message-token"
} as const;

function response(
  headers: readonly Readonly<{ name: string; value: string }>[],
  overrides: Record<string, unknown> = {}
): unknown {
  return {
    id: currentMessage.messageId,
    threadId: currentMessage.threadId,
    labelIds: ["INBOX"],
    snippet: "This body-derived snippet must not enter the projection.",
    payload: {
      mimeType: "multipart/mixed",
      headers,
      body: { data: "forbidden-body" },
      parts: [{ filename: "private.pdf", body: { attachmentId: "attachment-1" } }]
    },
    ...overrides
  };
}

function expectCode(operation: () => unknown, code: GmailProviderContractErrorV1["code"]) {
  expect(operation).toThrowError(
    expect.objectContaining({
      name: "GmailProviderContractErrorV1",
      message: "Gmail provider contract validation failed.",
      code
    })
  );
}

describe("Gmail current-message metadata contract v1", () => {
  it("compiles the one exact current-message metadata request", () => {
    const compiled = compileGmailCurrentMessageMetadataRequestV1(currentMessage);
    const url = new URL(compiled.url);

    expect(compiled).toEqual({
      operation: "current_message_metadata_get",
      method: "GET",
      url: compiled.url,
      headers: {
        Accept: "application/json",
        Authorization: "Bearer temporary-user-oauth-token",
        "X-Goog-Gmail-Access-Token": "temporary-current-message-token"
      },
      body: null,
      redirect: "error",
      cache: "no-store"
    });
    expect(url.origin).toBe("https://gmail.googleapis.com");
    expect(url.pathname).toBe(`/gmail/v1/users/me/messages/${currentMessage.messageId}`);
    expect([...url.searchParams.keys()]).toEqual([
      "format",
      "metadataHeaders",
      "metadataHeaders",
      "metadataHeaders",
      "metadataHeaders",
      "metadataHeaders"
    ]);
    expect(url.searchParams.get("format")).toBe("METADATA");
    expect(url.searchParams.getAll("metadataHeaders")).toEqual(
      gmailCurrentMessageMetadataHeadersV1
    );
    expect(Object.isFrozen(compiled)).toBe(true);
    expect(Object.isFrozen(compiled.headers)).toBe(true);
  });

  it("rejects malformed current-message identity and temporary credentials", () => {
    expectCode(
      () =>
        compileGmailCurrentMessageMetadataRequestV1({ ...currentMessage, messageId: "../send" }),
      "invalid_request"
    );
    expectCode(
      () =>
        compileGmailCurrentMessageMetadataRequestV1({
          ...currentMessage,
          temporaryUserOAuthToken: " token"
        }),
      "invalid_request"
    );
    expectCode(
      () =>
        compileGmailCurrentMessageMetadataRequestV1({
          ...currentMessage,
          temporaryMessageAccessToken: "token\nInjected: yes"
        }),
      "invalid_request"
    );
  });

  it("projects only bounded retained metadata and ignores body-derived fields", () => {
    const projected = projectGmailCurrentMessageMetadataV1(
      response([
        { name: "subject", value: "  Review   launch proposal  " },
        { name: "Reply-To", value: "Team Lead <Lead@Example.TEST>" },
        { name: "From", value: "fallback@example.test" },
        { name: "Message-ID", value: "<message.42@example.test>" },
        {
          name: "References",
          value: "<first@example.test> <second@example.test>"
        }
      ]),
      currentMessage
    );

    expect(projected).toEqual({
      messageId: currentMessage.messageId,
      threadId: currentMessage.threadId,
      proposedTaskTitle: "Review launch proposal",
      replyTo: "Lead@example.test",
      rfcMessageId: "<message.42@example.test>",
      references: ["<first@example.test>", "<second@example.test>"]
    });
    expect(projected).not.toHaveProperty("snippet");
    expect(projected).not.toHaveProperty("body");
    expect(projected).not.toHaveProperty("parts");
    expect(projected).not.toHaveProperty("headers");
    expect(Object.isFrozen(projected)).toBe(true);
    expect(Object.isFrozen(projected.references)).toBe(true);
  });

  it("uses a safe fallback title and From only when Reply-To is invalid", () => {
    const projected = projectGmailCurrentMessageMetadataV1(
      response([
        { name: "Subject", value: "   " },
        { name: "Reply-To", value: "one@example.test, two@example.test" },
        { name: "From", value: "Owner <Owner@Example.TEST>" },
        { name: "Message-ID", value: "not-an-rfc-message-id" },
        { name: "References", value: "<valid@example.test> invalid" }
      ]),
      currentMessage
    );

    expect(projected).toEqual({
      messageId: currentMessage.messageId,
      threadId: currentMessage.threadId,
      proposedTaskTitle: "Email follow-up",
      replyTo: "Owner@example.test",
      rfcMessageId: null,
      references: []
    });
  });

  it("bounds a long subject to the canonical task-title limit", () => {
    const projected = projectGmailCurrentMessageMetadataV1(
      response([{ name: "Subject", value: "x".repeat(500) }]),
      currentMessage
    );
    expect(projected.proposedTaskTitle).toHaveLength(360);
  });

  it("rejects response identity substitution, arbitrary headers, and duplicates", () => {
    expectCode(
      () =>
        projectGmailCurrentMessageMetadataV1(
          response([], { id: "differentMessage" }),
          currentMessage
        ),
      "identity_mismatch"
    );
    expectCode(
      () =>
        projectGmailCurrentMessageMetadataV1(
          response([{ name: "To", value: "private@example.test" }]),
          currentMessage
        ),
      "invalid_response"
    );
    expectCode(
      () =>
        projectGmailCurrentMessageMetadataV1(
          response([
            { name: "Subject", value: "First" },
            { name: "subject", value: "Second" }
          ]),
          currentMessage
        ),
      "invalid_response"
    );
    expectCode(
      () =>
        projectGmailCurrentMessageMetadataV1(
          response([{ name: "Subject", value: "Safe\nBcc: attacker@example.test" }]),
          currentMessage
        ),
      "invalid_response"
    );
  });
});
