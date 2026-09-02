import { readFile } from "node:fs/promises";

import { gmailAppsScriptCaptureScopesV1 } from "@uredan/application";
import { describe, expect, it } from "vitest";

const addonRoot = new URL("../../integrations/gmail-addon/", import.meta.url);

describe("Gmail Apps Script add-on source", () => {
  it("declares only the accepted temporary capture scopes and bounded origin", async () => {
    const manifest = JSON.parse(
      await readFile(new URL("appsscript.json", addonRoot), "utf8")
    ) as Record<string, unknown>;
    expect(manifest.oauthScopes).toEqual(gmailAppsScriptCaptureScopesV1);
    expect(manifest.urlFetchWhitelist).toEqual(["https://app.uredan.com/"]);
    expect(manifest).not.toHaveProperty("webapp");
    expect(manifest).not.toHaveProperty("executionApi");
  });

  it("re-reads the current provider message on render and action without forbidden content APIs", async () => {
    const source = await readFile(new URL("Code.js", addonRoot), "utf8");
    expect(source.match(/var projection = readCurrentMessage_\(event\);/gu)).toHaveLength(2);
    expect(source).toContain("GmailApp.setCurrentMessageAccessToken(event.gmail.accessToken)");
    expect(source).toContain("GmailApp.getMessageById(event.gmail.messageId)");
    expect(source).toContain("thread.getPermalink()");
    expect(source).toContain("ScriptApp.getIdentityToken()");
    expect(source).toContain("Utilities.getUuid()");
    for (const forbidden of [
      ".getPlainBody(",
      ".getBody(",
      ".getMessages(",
      ".getAttachments(",
      ".getLabels(",
      "GmailApp.search(",
      "GmailApp.getInbox",
      "Logger.",
      "console."
    ]) {
      expect(source).not.toContain(forbidden);
    }
  });

  it("keeps an explicitly blank edited title blocked instead of restoring the message subject", async () => {
    const source = await readFile(new URL("Code.js", addonRoot), "utf8");
    expect(source).toContain(
      'var title = normalizeEditedTitle_(readFormValue_(event, "taskTitle"));'
    );
    expect(source).toContain("if (!title)");
    expect(source).toContain("Enter a task title before adding this Gmail message.");
    expect(source).toContain("title: title");
    expect(source).not.toContain("title || projection.title");
  });

  it("shows only normalized and escaped account and future-reply presentation metadata", async () => {
    const source = await readFile(new URL("Code.js", addonRoot), "utf8");
    expect(source).toContain("Session.getActiveUser().getEmail()");
    expect(source).toContain("accountLabel: activeAccountLabel_()");
    expect(source).toContain('"<b>Gmail account</b><br>" + escapeCardText_');
    expect(source).toContain('"<b>Future reply address</b><br>" + escapeCardText_');
    expect(source).not.toContain("message.getTo(");
    expect(source).not.toContain("message.getCc(");
    expect(source).not.toContain("message.getBcc(");
  });

  it("maps bounded server codes and statuses without reflecting provider response text", async () => {
    const source = await readFile(new URL("Code.js", addonRoot), "utf8");
    for (const code of [
      "account_not_connected",
      "conflict",
      "invalid_request",
      "permission_required",
      "rate_limited",
      "read_only",
      "unauthorized",
      "unavailable"
    ]) {
      expect(source).toContain(`${code}:`);
    }
    for (const status of ["400", "401", "403", "409", "429", "503"]) {
      expect(source).toMatch(new RegExp(`(?:"${status}"|${status}):`, "u"));
    }
    expect(source).toContain("captureErrorCode_(status, result)");
    expect(source).not.toContain("setText(result.error)");
  });

  it("derives the success task link from the validated endpoint origin and canonical UUID only", async () => {
    const source = await readFile(new URL("Code.js", addonRoot), "utf8");
    expect(source).toContain("var taskUrl = plannerTaskUrl_(endpoint, result.taskId);");
    expect(source).toContain('endpointMatch[1] + "/planner?task=" + encodeURIComponent(taskId)');
    expect(source).toContain('.setText("Open task")');
    expect(source).toContain("CardService.newOpenLink().setUrl(outcome.taskUrl)");
    expect(source).toMatch(/\^\[0-9a-f\]\{8\}.*\[89ab\].*\$\/i/u);
    expect(source).not.toContain("result.taskUrl");
  });
});
