import { describe, expect, it } from "vitest";

import { CalendarIntegrationServiceError } from "./calendar-integration-service";
import {
  assertBodylessCalendarNotification,
  calendarAuthorizationForm,
  calendarJsonBody
} from "./calendar-integration-route";

const route = "https://app.uredan.test/api/integrations/calendar/test";

describe("calendar integration request boundaries", () => {
  it("accepts only the fixed same-origin authorization form contract", async () => {
    await expect(
      calendarAuthorizationForm(
        new Request(route, {
          method: "POST",
          body: new URLSearchParams({ returnTo: "/settings/integrations" })
        })
      )
    ).resolves.toEqual({ returnTo: "/settings/integrations" });

    await expect(
      calendarAuthorizationForm(
        new Request(route, {
          method: "POST",
          body: new URLSearchParams({ returnTo: "/planner" })
        })
      )
    ).rejects.toBeInstanceOf(CalendarIntegrationServiceError);
  });

  it("bounds chunked bodies even without Content-Length", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(4_097)));
        controller.close();
      }
    });
    const request = new Request(route, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half"
    } as RequestInit & { duplex: "half" });

    await expect(calendarJsonBody(request)).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("requires JSON media type and a valid bounded JSON value", async () => {
    await expect(
      calendarJsonBody(
        new Request(route, {
          method: "PATCH",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify({ selected: true })
        })
      )
    ).resolves.toEqual({ selected: true });

    await expect(
      calendarJsonBody(
        new Request(route, {
          method: "PATCH",
          headers: { "content-type": "text/plain" },
          body: "{}"
        })
      )
    ).rejects.toMatchObject({ code: "invalid_request" });
  });

  it("accepts only content-free Google push hints", () => {
    expect(() =>
      assertBodylessCalendarNotification(
        new Request(route, {
          method: "POST",
          headers: { "content-length": "0", "content-type": "application/json; utf-8" }
        })
      )
    ).not.toThrow();
    expect(() =>
      assertBodylessCalendarNotification(
        new Request(route, { method: "POST", body: "provider payload" })
      )
    ).toThrow("bodyless");
  });
});
