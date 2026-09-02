// biome-ignore-all lint/correctness/noUndeclaredVariables: Google Apps Script supplies these runtime globals.
// biome-ignore-all lint/correctness/noUnusedVariables: The add-on manifest invokes these global entrypoints.
/**
 * Uredan Gmail alpha add-on.
 *
 * Configure the exact Uredan capture endpoint as the script property
 * UREDAN_CAPTURE_ENDPOINT. This code intentionally has no persistence and
 * never logs or returns the raw event, message object, access token, identity
 * token, body, snippet, quoted history, labels, or attachments.
 */

var TITLE_LIMIT_ = 360;
var HEADER_LIMIT_ = 16 * 1024;
var REFERENCE_LIMIT_ = 50;
var CAPTURE_ENDPOINT_PROPERTY_ = "UREDAN_CAPTURE_ENDPOINT";
var CAPTURE_ERROR_MESSAGES_ = {
  account_not_connected: "Connect this Gmail account in Uredan before adding the message.",
  conflict: "This Gmail capture changed. Reopen the message and try again.",
  invalid_request: "The current Gmail message could not be validated. Reopen it and try again.",
  permission_required: "Reconnect this Gmail account in Uredan before adding the message.",
  rate_limited: "Uredan is receiving too many Gmail capture requests. Try again shortly.",
  read_only: "Gmail capture is unavailable while Uredan is read-only.",
  unauthorized:
    "The Gmail add-on identity could not be verified. Reopen the message and try again.",
  unavailable: "Gmail capture is temporarily unavailable. Try again shortly."
};
var CAPTURE_STATUS_ERROR_CODES_ = {
  400: "invalid_request",
  401: "unauthorized",
  403: "permission_required",
  409: "conflict",
  429: "rate_limited",
  503: "unavailable"
};
var CAPTURE_SERVER_ERROR_TEXT_CODES_ = {
  "Connect this Gmail account in Uredan before adding the message.": "account_not_connected",
  "Reconnect this Gmail account before adding the message.": "permission_required",
  "Gmail capture is unavailable while Uredan is read-only.": "read_only",
  "The current Gmail message could not be validated.": "invalid_request",
  "This Gmail capture changed. Reopen the message and try again.": "conflict",
  "Uredan is receiving too many Gmail capture requests. Try again shortly.": "rate_limited",
  "The Gmail add-on identity could not be verified.": "unauthorized",
  "Gmail capture is temporarily unavailable.": "unavailable"
};

function onGmailMessageOpen(event) {
  var projection = readCurrentMessage_(event);
  return [buildCaptureCard_(projection, null)];
}

function captureCurrentGmailMessage(event) {
  try {
    // Card inputs are presentation only. Provider identity, resource identity,
    // metadata, and backlink are recomputed from the current provider event.
    var projection = readCurrentMessage_(event);
    var title = normalizeEditedTitle_(readFormValue_(event, "taskTitle"));
    if (!title) {
      return notificationResponse_("Enter a task title before adding this Gmail message.");
    }
    var placement = readFormValue_(event, "placement") || "braindump";
    var destination = placement === "today" ? { kind: "today" } : { kind: "braindump" };
    var identityToken = ScriptApp.getIdentityToken();
    if (!identityToken) throw new Error("identity_unavailable");
    var endpoint = captureEndpoint_();
    var request = {
      version: 1,
      interactionId: Utilities.getUuid(),
      platform: platform_(event),
      message: {
        messageId: projection.messageId,
        threadId: projection.threadId,
        subject: projection.title,
        title: title,
        replyTo: projection.replyTo,
        rfcMessageId: projection.rfcMessageId,
        references: projection.references,
        externalUrl: projection.externalUrl
      },
      destination: destination
    };
    var response = UrlFetchApp.fetch(endpoint, {
      method: "post",
      contentType: "application/json; charset=utf-8",
      headers: { Authorization: "Bearer " + identityToken },
      payload: JSON.stringify(request),
      followRedirects: false,
      muteHttpExceptions: true
    });
    var status = response.getResponseCode();
    var text = response.getContentText();
    if (text.length > 4096) throw new Error("response_oversized");
    var result = null;
    try {
      result = JSON.parse(text);
    } catch (_) {
      if (status === 200 || status === 201) throw new Error("response_invalid");
    }
    if (status !== 200 && status !== 201) {
      throw captureServerError_(status, result);
    }
    if (!result || (result.result !== "created" && result.result !== "already_added")) {
      throw new Error("response_invalid");
    }
    var message = result.result === "already_added" ? "Already added" : "Added to Uredan";
    var taskUrl = plannerTaskUrl_(endpoint, result.taskId);
    if (!taskUrl) throw new Error("response_invalid");
    return CardService.newActionResponseBuilder()
      .setNavigation(
        CardService.newNavigation().updateCard(
          buildCaptureCard_(projection, { message: message, taskUrl: taskUrl })
        )
      )
      .setNotification(CardService.newNotification().setText(message))
      .build();
  } catch (error) {
    return notificationResponse_(captureErrorMessage_(error));
  }
}

function readCurrentMessage_(event) {
  if (
    !event ||
    !event.commonEventObject ||
    event.commonEventObject.hostApp !== "GMAIL" ||
    !event.gmail ||
    !event.gmail.accessToken ||
    !event.gmail.messageId
  ) {
    throw new Error("invalid_current_message_event");
  }
  GmailApp.setCurrentMessageAccessToken(event.gmail.accessToken);
  var message = GmailApp.getMessageById(event.gmail.messageId);
  if (!message || message.getId() !== event.gmail.messageId) {
    throw new Error("message_identity_mismatch");
  }
  var thread = message.getThread();
  var threadId = thread.getId();
  if (event.gmail.threadId && threadId !== event.gmail.threadId) {
    throw new Error("thread_identity_mismatch");
  }
  return {
    messageId: message.getId(),
    threadId: threadId,
    title: normalizeTitle_(message.getSubject()),
    accountLabel: activeAccountLabel_(),
    replyTo: normalizeAddress_(message.getReplyTo() || message.getFrom()),
    rfcMessageId: normalizeRfcMessageId_(boundedHeader_(message.getHeader("Message-ID"))),
    references: normalizeReferences_(boundedHeader_(message.getHeader("References"))),
    externalUrl: thread.getPermalink()
  };
}

function buildCaptureCard_(projection, outcome) {
  var section = CardService.newCardSection();
  var context = [];
  if (projection.accountLabel) {
    context.push("<b>Gmail account</b><br>" + escapeCardText_(projection.accountLabel));
  }
  if (projection.replyTo) {
    context.push("<b>Future reply address</b><br>" + escapeCardText_(projection.replyTo));
  }
  if (context.length > 0) {
    section.addWidget(CardService.newTextParagraph().setText(context.join("<br><br>")));
  }
  if (outcome) {
    section
      .addWidget(CardService.newTextParagraph().setText(outcome.message))
      .addWidget(
        CardService.newButtonSet().addButton(
          CardService.newTextButton()
            .setText("Open task")
            .setOpenLink(CardService.newOpenLink().setUrl(outcome.taskUrl))
        )
      );
  } else {
    section
      .addWidget(
        CardService.newTextInput()
          .setFieldName("taskTitle")
          .setTitle("Task title")
          .setValue(projection.title)
      )
      .addWidget(
        CardService.newSelectionInput()
          .setFieldName("placement")
          .setTitle("Add to")
          .setType(CardService.SelectionInputType.DROPDOWN)
          .addItem("Braindump", "braindump", true)
          .addItem("Today", "today", false)
      )
      .addWidget(
        CardService.newButtonSet().addButton(
          CardService.newTextButton()
            .setText("Add")
            .setTextButtonStyle(CardService.TextButtonStyle.FILLED)
            .setOnClickAction(CardService.newAction().setFunctionName("captureCurrentGmailMessage"))
        )
      );
  }
  return CardService.newCardBuilder()
    .setHeader(CardService.newCardHeader().setTitle("Add to Uredan"))
    .addSection(section)
    .build();
}

function captureEndpoint_() {
  var value = PropertiesService.getScriptProperties().getProperty(CAPTURE_ENDPOINT_PROPERTY_);
  if (!captureEndpointMatch_(value)) {
    throw new Error("invalid_capture_endpoint");
  }
  return value;
}

function captureEndpointMatch_(value) {
  if (typeof value !== "string") return null;
  var match = value.match(
    /^(https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)\/api\/integrations\/gmail\/add-on\/capture$/
  );
  return match && match[1].indexOf("..") === -1 ? match : null;
}

function plannerTaskUrl_(endpoint, taskId) {
  var endpointMatch = captureEndpointMatch_(endpoint);
  if (
    !endpointMatch ||
    typeof taskId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)
  ) {
    return null;
  }
  return endpointMatch[1] + "/planner?task=" + encodeURIComponent(taskId);
}

function captureServerError_(status, result) {
  var error = new Error("capture_rejected");
  error.captureCode = captureErrorCode_(status, result);
  return error;
}

function captureErrorCode_(status, result) {
  var candidate = null;
  if (result && typeof result === "object") {
    if (typeof result.code === "string") candidate = result.code;
    else if (typeof result.errorCode === "string") candidate = result.errorCode;
    else if (
      typeof result.error === "string" &&
      Object.prototype.hasOwnProperty.call(CAPTURE_SERVER_ERROR_TEXT_CODES_, result.error)
    ) {
      candidate = CAPTURE_SERVER_ERROR_TEXT_CODES_[result.error];
    }
  }
  if (candidate && Object.prototype.hasOwnProperty.call(CAPTURE_ERROR_MESSAGES_, candidate)) {
    return candidate;
  }
  return CAPTURE_STATUS_ERROR_CODES_[String(status)] || "unavailable";
}

function captureErrorMessage_(error) {
  var code = error && typeof error.captureCode === "string" ? error.captureCode : "unavailable";
  return Object.prototype.hasOwnProperty.call(CAPTURE_ERROR_MESSAGES_, code)
    ? CAPTURE_ERROR_MESSAGES_[code]
    : CAPTURE_ERROR_MESSAGES_.unavailable;
}

function notificationResponse_(message) {
  return CardService.newActionResponseBuilder()
    .setNotification(CardService.newNotification().setText(message))
    .build();
}

function platform_(event) {
  var value = event.commonEventObject && event.commonEventObject.platform;
  if (value !== "WEB" && value !== "IOS" && value !== "ANDROID") {
    throw new Error("invalid_platform");
  }
  return value;
}

function readFormValue_(event, name) {
  var formInputs = event.commonEventObject && event.commonEventObject.formInputs;
  var values = formInputs && formInputs[name] && formInputs[name].stringInputs;
  var value = values && values.value && values.value[0];
  return typeof value === "string" ? value : "";
}

function boundedHeader_(value) {
  if (typeof value !== "string" || value.length > HEADER_LIMIT_) {
    return "";
  }
  for (var index = 0; index < value.length; index += 1) {
    var codePoint = value.charCodeAt(index);
    if (
      codePoint <= 31 ||
      codePoint === 127 ||
      (codePoint >= 8234 && codePoint <= 8238) ||
      (codePoint >= 8294 && codePoint <= 8297)
    ) {
      return "";
    }
  }
  return value.trim();
}

function normalizeEditedTitle_(value) {
  return boundedHeader_(String(value || ""))
    .replace(/\s+/g, " ")
    .slice(0, TITLE_LIMIT_);
}

function normalizeTitle_(value) {
  var title = normalizeEditedTitle_(value);
  return (title || "Email follow-up").slice(0, TITLE_LIMIT_);
}

function activeAccountLabel_() {
  try {
    return normalizeAddress_(Session.getActiveUser().getEmail());
  } catch (_) {
    return null;
  }
}

function escapeCardText_(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeAddress_(value) {
  var safe = boundedHeader_(String(value || ""));
  var angle = safe.match(/^[^<>]*<([^<>]+)>$/);
  var candidate = (angle ? angle[1] : safe).trim();
  if (!/^[^\s,@<>]+@[^\s,@<>]+\.[^\s,@<>]+$/.test(candidate)) return null;
  var at = candidate.lastIndexOf("@");
  return candidate.slice(0, at) + "@" + candidate.slice(at + 1).toLowerCase();
}

function normalizeRfcMessageId_(value) {
  return /^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/.test(value) ? value : null;
}

function normalizeReferences_(value) {
  if (!value) return [];
  var references = value.split(/\s+/);
  if (references.length > REFERENCE_LIMIT_) return [];
  var seen = {};
  for (var index = 0; index < references.length; index += 1) {
    var reference = references[index];
    if (!normalizeRfcMessageId_(reference) || seen[reference]) return [];
    seen[reference] = true;
  }
  return references;
}
