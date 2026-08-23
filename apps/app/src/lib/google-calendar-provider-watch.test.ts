import { describe, expect, it, vi } from "vitest";

import {
  createGoogleCalendarWatch,
  stopGoogleCalendarWatch,
  validateGoogleCalendarNotification
} from "./google-calendar-provider";
import { googleCalendarJsonResponse as jsonResponse } from "./google-calendar-provider.test-support";

describe("Google Calendar watch and notification transport", () => {
  it("creates, validates, and stops a content-free watch channel", async () => {
    const channelId = "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58";
    const channelToken = "opaque-high-entropy-channel-token";
    const resourceId = "opaque-resource-id";
    const resourceUri =
      "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.com/events?alt=json";
    const fetchProvider = vi
      .fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        jsonResponse({
          id: channelId,
          token: channelToken,
          resourceId,
          resourceUri,
          expiration: "1786280400000"
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const channel = await createGoogleCalendarWatch({
      accessToken: "access-token",
      calendarExternalId: "calendar@example.com",
      channelId,
      channelToken,
      webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
      ttlSeconds: 518_400,
      fetch: fetchProvider
    });
    expect(channel).toMatchObject({ channelId, channelToken, resourceId });
    expect(JSON.parse(String(fetchProvider.mock.calls[0]?.[1]?.body))).toEqual({
      id: channelId,
      type: "web_hook",
      address: "https://app.uredan.test/api/integrations/calendar/google/notifications",
      token: channelToken,
      params: { ttl: "518400" }
    });
    expect(
      validateGoogleCalendarNotification(
        new Headers({
          "x-goog-channel-id": channelId,
          "x-goog-channel-token": channelToken,
          "x-goog-resource-id": resourceId,
          "x-goog-resource-uri": resourceUri,
          "x-goog-resource-state": "sync",
          "x-goog-message-number": "1"
        }),
        channel
      )
    ).toEqual({ kind: "sync", messageNumber: "1" });
    await expect(
      stopGoogleCalendarWatch({
        accessToken: "access-token",
        channelId,
        resourceId,
        fetch: fetchProvider
      })
    ).resolves.toBe("stopped");

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId,
            resourceUri:
              "https://www.googleapis.com/calendar/v3/calendars/calendar@example.com/events",
            expiration: "1786280400000"
          })
      })
    ).resolves.toMatchObject({ channelId, channelToken });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            token: "substituted-token",
            resourceId,
            resourceUri
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId,
            resourceUri:
              "https://www.googleapis.com/calendar/v3/calendars/calendar%2540example.com/events"
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });

    await expect(
      createGoogleCalendarWatch({
        accessToken: "access-token",
        calendarExternalId: "calendar@example.com",
        channelId,
        channelToken,
        webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
        fetch: async () =>
          jsonResponse({
            id: channelId,
            resourceId: "r".repeat(1_025),
            resourceUri
          })
      })
    ).rejects.toMatchObject({ code: "provider_response" });
  });

  it.each(["?alt=media", "?alt=json&alt=json", "?key=provider-key", "?alt=json#substituted"])(
    "rejects an unsafe watch resource URI suffix %s",
    async (suffix) => {
      const channelId = "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58";
      await expect(
        createGoogleCalendarWatch({
          accessToken: "access-token",
          calendarExternalId: "calendar@example.com",
          channelId,
          channelToken: "opaque-high-entropy-channel-token",
          webhookUrl: "https://app.uredan.test/api/integrations/calendar/google/notifications",
          fetch: async () =>
            jsonResponse({
              id: channelId,
              resourceId: "opaque-resource-id",
              resourceUri: `https://www.googleapis.com/calendar/v3/calendars/calendar%40example.com/events${suffix}`
            })
        })
      ).rejects.toMatchObject({ code: "provider_response" });
    }
  );

  it("rejects substituted watch notifications without parsing a body", () => {
    expect(() =>
      validateGoogleCalendarNotification(
        new Headers({
          "x-goog-channel-id": "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
          "x-goog-channel-token": "wrong-token",
          "x-goog-resource-id": "resource",
          "x-goog-resource-uri": "https://www.googleapis.com/calendar/v3/calendars/id/events",
          "x-goog-resource-state": "exists",
          "x-goog-message-number": "2"
        }),
        {
          channelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
          channelToken: "expected-token",
          resourceId: "resource",
          resourceUri: "https://www.googleapis.com/calendar/v3/calendars/id/events"
        }
      )
    ).toThrow("could not be verified");
  });
});
