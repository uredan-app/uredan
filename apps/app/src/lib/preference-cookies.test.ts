import { describe, expect, it } from "vitest";

import {
  migratePreferenceCookies,
  readPreferenceCookieHeader,
  readPreferenceCookieStore
} from "./preference-cookies";

describe("preference cookie namespace migration", () => {
  it("copies validated transitional values before expiring their former names", () => {
    const request = new Request("https://app.uredan.example/planner", {
      headers: {
        cookie: "nunc_timezone=Europe%2FZagreb; nunc_color_mode=dark; nunc_visual_theme=ocean"
      }
    });

    const response = migratePreferenceCookies(request, new Response(null, { status: 204 }));
    const cookies = response.headers.getSetCookie();

    expect(cookies).toEqual(
      expect.arrayContaining([
        expect.stringContaining("uredan_timezone=Europe%2FZagreb"),
        expect.stringContaining("uredan_color_mode=dark"),
        expect.stringContaining("uredan_visual_theme=ocean"),
        expect.stringContaining("nunc_timezone=; Path=/; Max-Age=0"),
        expect.stringContaining("nunc_color_mode=; Path=/; Max-Age=0"),
        expect.stringContaining("nunc_visual_theme=; Path=/; Max-Age=0")
      ])
    );
    expect(cookies.every((cookie) => cookie.includes("Secure"))).toBe(true);
  });

  it("keeps a canonical value authoritative and removes an invalid transitional value", () => {
    const request = new Request("http://localhost:3000/planner", {
      headers: { cookie: "uredan_color_mode=light; nunc_color_mode=invalid" }
    });

    const response = migratePreferenceCookies(request, new Response(null, { status: 204 }));
    const cookies = response.headers.getSetCookie();

    expect(cookies).toEqual([expect.stringContaining("nunc_color_mode=; Path=/; Max-Age=0")]);
    expect(cookies[0]).not.toContain("Secure");
  });

  it("reads canonical values first and supports the transition in header and store adapters", () => {
    expect(
      readPreferenceCookieHeader(
        "nunc_timezone=Europe%2FZagreb; uredan_timezone=America%2FNew_York",
        "timezone"
      )
    ).toBe("America/New_York");
    expect(readPreferenceCookieHeader("nunc_color_mode=dark", "colorMode")).toBe("dark");

    const values = new Map([["nunc_visual_theme", { value: "ocean" }]]);
    expect(readPreferenceCookieStore((name) => values.get(name), "visualTheme")).toBe("ocean");
  });
});
