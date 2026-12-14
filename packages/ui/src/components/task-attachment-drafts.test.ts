import { describe, expect, it } from "vitest";

import {
  containsHttpsUrl,
  draftsFromDataTransfer,
  imageUrlDraftErrors,
  imageUrlFromDataTransfer,
  isTaskAttachmentDraftError,
  TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE,
  TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE,
  type TaskAttachmentDraft,
  TaskAttachmentDraftError,
  taskAttachmentDraftErrors,
  taskNotAddedMessage
} from "./task-attachment-drafts";

describe("attachment drag data", () => {
  it("stages dropped files through the same attachment draft contract", () => {
    const file = new File(["brief"], "project-brief.pdf", { type: "application/pdf" });
    const drafts = draftsFromDataTransfer({
      files: [file] as unknown as FileList,
      getData: () => ""
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ kind: "file", file, previewUrl: null });
  });

  it("stages one exact HTTPS image URL but leaves ordinary dragged text alone", () => {
    expect(
      draftsFromDataTransfer({
        files: [] as unknown as FileList,
        getData: (type) =>
          type === "text/uri-list" ? "https://images.example.test/garden.jpg" : ""
      })
    ).toMatchObject([{ kind: "image_url", url: "https://images.example.test/garden.jpg" }]);
    expect(
      draftsFromDataTransfer({
        files: [] as unknown as FileList,
        getData: (type) => (type === "text/plain" ? "ordinary dragged words" : "")
      })
    ).toEqual([]);
  });

  it("falls back to file items when the browser exposes an empty files list", () => {
    const file = new File(["brief"], "brief.pdf", { type: "application/pdf" });
    const drafts = draftsFromDataTransfer({
      files: [] as unknown as FileList,
      items: [
        {
          kind: "file",
          getAsFile: () => file
        }
      ] as unknown as DataTransferItemList,
      getData: () => ""
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ kind: "file", file });
  });
});

describe("attachments kept on the device until they upload (ADR 0056)", () => {
  const urlTransfer = {
    files: [] as unknown as FileList,
    getData: (type: string) =>
      type === "text/uri-list" ? "# comment\nhttps://images.example.test/garden.jpg" : ""
  };

  it("leaves an image URL as text when image URLs are not staged", () => {
    expect(draftsFromDataTransfer(urlTransfer, { imageUrls: false })).toEqual([]);
    expect(imageUrlFromDataTransfer(urlTransfer)).toBe("https://images.example.test/garden.jpg");
  });

  it("still stages dropped files when image URLs are not staged", () => {
    const file = new File(["brief"], "brief.pdf", { type: "application/pdf" });
    const drafts = draftsFromDataTransfer(
      { files: [file] as unknown as FileList, getData: () => "" },
      { imageUrls: false }
    );
    expect(drafts).toMatchObject([{ kind: "file", file }]);
  });

  it("scopes a draft error to the files that are still staged", () => {
    const error = new TaskAttachmentDraftError(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, [
      "kept",
      "removed"
    ]);
    const staged = [
      { id: "kept", kind: "image_url" as const, url: "https://images.example.test/a.jpg" },
      { id: "other", kind: "image_url" as const, url: "https://images.example.test/b.jpg" }
    ];
    expect(taskAttachmentDraftErrors(error, staged)).toEqual({
      kept: TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE
    });
  });

  it("recognises a draft error by its name across module copies", () => {
    const foreign = Object.assign(new Error("No room"), {
      name: "TaskAttachmentDraftError",
      attachmentIds: ["a"]
    });
    expect(isTaskAttachmentDraftError(foreign)).toBe(true);
    expect(isTaskAttachmentDraftError(new Error("Offline"))).toBe(false);
    expect(isTaskAttachmentDraftError(new TaskAttachmentDraftError("No room", ["a"]))).toBe(true);
  });

  it("names a task the composer could not restore, with a refused file's reason", () => {
    expect(
      taskNotAddedMessage(
        "Share the walkthrough",
        new TaskAttachmentDraftError(TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE, ["a"])
      )
    ).toBe(
      "“Share the walkthrough” was not added. Not enough space on this device to keep this file until it uploads."
    );
    expect(taskNotAddedMessage("Pay rent", new TaskAttachmentDraftError("No room.", ["a"]))).toBe(
      "“Pay rent” was not added. No room."
    );
    expect(taskNotAddedMessage("Pay rent", new Error("Server unavailable"))).toBe(
      "“Pay rent” was not added. Try adding it again."
    );
  });
});

describe("offline image links", () => {
  it("finds an HTTPS link anywhere in the title, but not other text or schemes", () => {
    expect(containsHttpsUrl("https://images.example.test/garden.jpg")).toBe(true);
    expect(containsHttpsUrl("Review https://images.example.test/garden.jpg today")).toBe(true);
    expect(containsHttpsUrl("Water the plants")).toBe(false);
    expect(containsHttpsUrl("http://images.example.test/garden.jpg")).toBe(false);
    expect(containsHttpsUrl("https://user:secret@images.example.test/garden.jpg")).toBe(false);
    expect(containsHttpsUrl("")).toBe(false);
  });

  it("refuses only image-URL drafts, which are never queued for a later fetch", () => {
    const file = new File(["brief"], "brief.pdf", { type: "application/pdf" });
    const drafts: TaskAttachmentDraft[] = [
      { id: "file", kind: "file", file, previewUrl: null },
      { id: "link", kind: "image_url", url: "https://images.example.test/garden.jpg" }
    ];

    expect(imageUrlDraftErrors(drafts)).toEqual({
      link: TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE
    });
    expect(imageUrlDraftErrors([drafts[0]!])).toEqual({});
  });
});
