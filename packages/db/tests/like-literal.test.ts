import { describe, expect, it } from "vitest";

import { likeLiteral } from "../src";

describe("likeLiteral", () => {
  it("escapes the LIKE wildcards and the escape character, and nothing else", () => {
    expect(likeLiteral("%")).toBe("\\%");
    expect(likeLiteral("_")).toBe("\\_");
    expect(likeLiteral("\\")).toBe("\\\\");
    expect(likeLiteral("50%_off\\draft")).toBe("50\\%\\_off\\\\draft");
    expect(likeLiteral("plain name.pdf")).toBe("plain name.pdf");
  });
});
