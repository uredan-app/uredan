import { describe, expect, it } from "vitest";

import { listCustomIconUrl, resolveListCustomIconUrl } from "./task-list-custom-icon";

describe("List custom icon URLs", () => {
  it("only builds a URL for a List that reports a stored icon", () => {
    expect(resolveListCustomIconUrl({ id: "list-1", version: 4, hasCustomIcon: true })).toBe(
      listCustomIconUrl("list-1", 4)
    );
    expect(resolveListCustomIconUrl({ id: "list-1", version: 4, hasCustomIcon: false })).toBeNull();
  });

  it("keeps the known URL when a payload does not report custom-icon state", () => {
    const previous = listCustomIconUrl("list-1", 4);

    expect(resolveListCustomIconUrl({ id: "list-1", version: 5 }, previous)).toBe(previous);
    expect(resolveListCustomIconUrl({ id: "list-1", version: 5 }, null)).toBeNull();
    expect(resolveListCustomIconUrl({ id: "list-1", version: 5 })).toBeUndefined();
  });

  it("keys the URL by List version so a replaced icon is not served from cache", () => {
    expect(listCustomIconUrl("list-1", 4)).not.toBe(listCustomIconUrl("list-1", 5));
    expect(listCustomIconUrl("a/b", 1)).toContain("a%2Fb");
  });
});
