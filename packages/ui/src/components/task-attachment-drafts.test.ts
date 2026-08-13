import { describe, expect, it } from "vitest";

import { draftsFromDataTransfer } from "./task-attachment-drafts";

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
