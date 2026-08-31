import { Buffer } from "node:buffer";

import { describe, expect, it } from "vitest";

import {
  compileGmailDraftCreateRequestV1,
  GMAIL_DRAFT_BODY_MAX_LENGTH_V1,
  GMAIL_DRAFT_RECIPIENT_LIMIT_V1,
  GmailProviderContractErrorV1,
  parseGmailDraftProviderContextV1,
  parseGmailReviewedDraftFieldsV1
} from "../src";

const reviewedFields = {
  to: ["Owner@Example.TEST"],
  cc: ["reviewer@example.test"],
  bcc: [],
  subject: "Re: Café launch",
  body: "Hello,\n\nThe reviewed body is complete."
} as const;
const retainedThread = {
  kind: "retained_thread",
  threadId: "18d0f00aa1",
  inReplyTo: "<message.42@example.test>",
  references: ["<first@example.test>", "<message.42@example.test>"]
} as const;

function expectInvalid(operation: () => unknown) {
  expect(operation).toThrowError(
    expect.objectContaining({
      name: "GmailProviderContractErrorV1",
      message: "Gmail provider contract validation failed.",
      code: "invalid_request"
    })
  );
}

function decodeRequestBody(body: string) {
  const parsed = JSON.parse(body) as { message: { raw: string; threadId?: string } };
  return {
    message: parsed.message,
    mime: Buffer.from(parsed.message.raw, "base64url").toString("utf8")
  };
}

function decodeMimeBody(mime: string): string {
  const encoded = mime.split("\r\n\r\n")[1]?.replace(/\s/gu, "") ?? "";
  return Buffer.from(encoded, "base64").toString("utf8");
}

function decodeMimeSubject(mime: string): string {
  const subjectHeader = mime.match(/^Subject: (.+(?:\r\n .+)*)$/mu)?.[1] ?? "";
  return [...subjectHeader.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/gu)]
    .map((match) => Buffer.from(match[1]!, "base64").toString("utf8"))
    .join("");
}

function decodeMimeAddressList(mime: string, name: "To" | "Cc" | "Bcc"): string[] {
  const header = mime.match(new RegExp(`^${name}: (.+(?:\\r\\n .+)*)$`, "mu"))?.[1] ?? "";
  return header
    .replace(/\r\n[ \t]+/gu, " ")
    .split(", ")
    .filter(Boolean);
}

function decodeMimeReferences(mime: string): string[] {
  const header = mime.match(/^References: (.+(?:\r\n .+)*)$/mu)?.[1] ?? "";
  return header
    .replace(/\r\n[ \t]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

describe("reviewed Gmail draft request compiler v1", () => {
  it("compiles only users.drafts.create with deterministic reviewed MIME", () => {
    const request = compileGmailDraftCreateRequestV1({
      accessToken: "gmail-compose-access-token",
      reviewedFields,
      providerContext: retainedThread
    });
    const { message, mime } = decodeRequestBody(request.body);

    expect(request).toMatchObject({
      operation: "draft_create",
      method: "POST",
      url: "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
      headers: {
        Accept: "application/json",
        Authorization: "Bearer gmail-compose-access-token",
        "Content-Type": "application/json; charset=UTF-8"
      },
      redirect: "error",
      cache: "no-store"
    });
    expect(new URL(request.url).search).toBe("");
    expect(message.threadId).toBe("18d0f00aa1");
    expect(mime).toContain("MIME-Version: 1.0\r\n");
    expect(mime).toContain("To: Owner@Example.TEST\r\n");
    expect(mime).toContain("Cc: reviewer@example.test\r\n");
    expect(mime).not.toContain("\r\nBcc:");
    expect(mime).toContain("In-Reply-To: <message.42@example.test>\r\n");
    expect(mime).toContain("References: <first@example.test> <message.42@example.test>\r\n");
    expect(mime).toContain("Content-Type: text/plain; charset=UTF-8\r\n");
    expect(mime).toContain("Content-Transfer-Encoding: base64\r\n");
    expect(decodeMimeSubject(mime)).toBe(reviewedFields.subject);
    expect(decodeMimeBody(mime)).toBe("Hello,\r\n\r\nThe reviewed body is complete.");
    expect(Object.isFrozen(request)).toBe(true);
    expect(Object.isFrozen(request.headers)).toBe(true);

    const repeated = compileGmailDraftCreateRequestV1({
      accessToken: "gmail-compose-access-token",
      reviewedFields,
      providerContext: retainedThread
    });
    expect(repeated).toEqual(request);
  });

  it("omits thread and reply headers when the reviewed draft is unlinked", () => {
    const request = compileGmailDraftCreateRequestV1({
      accessToken: "gmail-compose-access-token",
      reviewedFields: {
        to: [],
        cc: [],
        bcc: ["private@example.test"],
        subject: "Standalone task",
        body: ""
      },
      providerContext: { kind: "new_message" }
    });
    const { message, mime } = decodeRequestBody(request.body);

    expect(message).not.toHaveProperty("threadId");
    expect(mime).toContain("Bcc: private@example.test\r\n");
    expect(mime).not.toContain("In-Reply-To:");
    expect(mime).not.toContain("References:");
    expect(decodeMimeBody(mime)).toBe("");
  });

  it("preserves every reviewed recipient when long address headers are folded", () => {
    const recipients = Array.from(
      { length: GMAIL_DRAFT_RECIPIENT_LIMIT_V1 },
      (_, index) => `reviewer-${index}-${"x".repeat(32)}@example.test`
    );
    const request = compileGmailDraftCreateRequestV1({
      accessToken: "gmail-compose-access-token",
      reviewedFields: {
        to: recipients,
        cc: [],
        bcc: [],
        subject: "Reviewed recipient boundary",
        body: "Every recipient remains explicit after MIME folding."
      },
      providerContext: { kind: "new_message" }
    });
    const { mime } = decodeRequestBody(request.body);

    expect(mime).toContain(",\r\n ");
    expect(decodeMimeAddressList(mime, "To")).toEqual(recipients);
  });

  it("preserves whitespace-separated message IDs when long References headers are folded", () => {
    const references = Array.from(
      { length: 40 },
      (_, index) => `<reference-${index}-${"x".repeat(32)}@example.test>`
    );
    const inReplyTo = "<current-message@example.test>";
    const request = compileGmailDraftCreateRequestV1({
      accessToken: "gmail-compose-access-token",
      reviewedFields,
      providerContext: {
        kind: "retained_thread",
        threadId: "18d0f00aa1",
        inReplyTo,
        references
      }
    });
    const { mime } = decodeRequestBody(request.body);
    const referencesHeader = mime.match(/^References: (.+(?:\r\n .+)*)$/mu)?.[0] ?? "";

    expect(referencesHeader).toContain("\r\n ");
    expect(referencesHeader).not.toContain(",");
    expect(decodeMimeReferences(mime)).toEqual([...references, inReplyTo]);
  });

  it("preserves reviewed content and freezes the provider command values", () => {
    const parsed = parseGmailReviewedDraftFieldsV1(reviewedFields);
    const context = parseGmailDraftProviderContextV1(retainedThread);
    expect(parsed.to).toEqual(["Owner@Example.TEST"]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.to)).toBe(true);
    expect(Object.isFrozen(parsed.cc)).toBe(true);
    expect(Object.isFrozen(parsed.bcc)).toBe(true);
    expect(Object.isFrozen(context)).toBe(true);
    if (context.kind === "retained_thread") expect(Object.isFrozen(context.references)).toBe(true);
  });

  it("rejects missing, malformed, duplicated, or injected reviewed fields", () => {
    const invalidFixtures: unknown[] = [
      { ...reviewedFields, to: [], cc: [], bcc: [] },
      { ...reviewedFields, to: ["not-an-address"] },
      { ...reviewedFields, to: ["same@example.test", "same@example.test"] },
      { ...reviewedFields, subject: "Safe\r\nBcc: attacker@example.test" },
      { ...reviewedFields, subject: "   " },
      { ...reviewedFields, taskNotes: "Do not copy this into the draft." }
    ];
    for (const fixture of invalidFixtures) {
      expectInvalid(() => parseGmailReviewedDraftFieldsV1(fixture));
    }
    for (const context of [
      { ...retainedThread, threadId: "../messages/send" },
      { ...retainedThread, inReplyTo: "message.42@example.test" },
      { ...retainedThread, references: ["not-a-message-id"] }
    ]) {
      expectInvalid(() => parseGmailDraftProviderContextV1(context));
    }
  });

  it("rejects oversized content and credentials before any provider request exists", () => {
    expectInvalid(() =>
      compileGmailDraftCreateRequestV1({
        accessToken: "token\nInjected: yes",
        reviewedFields,
        providerContext: retainedThread
      })
    );
    expectInvalid(() =>
      compileGmailDraftCreateRequestV1({
        accessToken: "gmail-compose-access-token",
        reviewedFields: {
          ...reviewedFields,
          body: "x".repeat(GMAIL_DRAFT_BODY_MAX_LENGTH_V1 + 1)
        },
        providerContext: retainedThread
      })
    );
  });

  it("surfaces only a content-free contract error", () => {
    try {
      compileGmailDraftCreateRequestV1({
        accessToken: "gmail-compose-access-token",
        reviewedFields: { ...reviewedFields, to: ["private-value"] },
        providerContext: retainedThread
      });
    } catch (error) {
      expect(error).toBeInstanceOf(GmailProviderContractErrorV1);
      expect(String(error)).not.toContain("private-value");
      return;
    }
    throw new Error("Expected invalid draft input to fail.");
  });
});
