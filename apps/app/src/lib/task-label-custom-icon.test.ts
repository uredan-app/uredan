import { describe, expect, it } from "vitest";

import { labelCustomIconUrl, resolveLabelCustomIconUrl } from "./task-label-custom-icon";

const labelId = "33333333-3333-4333-8333-333333333333";

describe("label custom icon URLs", () => {
  it("only builds a URL for a label that reports a stored icon", () => {
    expect(resolveLabelCustomIconUrl({ id: labelId, version: 4, hasCustomIcon: true })).toBe(
      labelCustomIconUrl(labelId, 4)
    );
    expect(resolveLabelCustomIconUrl({ id: labelId, version: 4, hasCustomIcon: false })).toBeNull();
  });

  it("re-keys the known URL when a payload does not report custom-icon state", () => {
    expect(
      resolveLabelCustomIconUrl({ id: labelId, version: 5 }, labelCustomIconUrl(labelId, 4))
    ).toBe(labelCustomIconUrl(labelId, 5));
    expect(resolveLabelCustomIconUrl({ id: labelId, version: 5 }, null)).toBeNull();
    expect(resolveLabelCustomIconUrl({ id: labelId, version: 5 })).toBeNull();
  });

  it("keys the URL by label version so a replaced icon is not served from cache", () => {
    expect(labelCustomIconUrl(labelId, 4)).not.toBe(labelCustomIconUrl(labelId, 5));
    expect(labelCustomIconUrl("a/b", 1)).toContain("a%2Fb");
  });
});
