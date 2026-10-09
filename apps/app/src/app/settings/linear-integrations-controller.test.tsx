import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import {
  linearSettingsAccount,
  linearSettingsAccounts
} from "../../../test-fixtures/linear-settings";
import {
  LinearIntegrationsController,
  linearCallbackNotification,
  presentLinearAccount
} from "./linear-integrations-controller";

describe("Linear integration account presentation", () => {
  it("uses native relative consent and keeps create permission independent from read access", () => {
    const html = renderToStaticMarkup(
      <LinearIntegrationsController {...linearSettingsAccounts} timeZone="UTC" />
    );
    expect(html).toContain('<form action="/api/integrations/linear/connect" method="post">');
    expect(html).toContain("Add another Linear account");
    expect(html).toContain("Issue creation unavailable");
    expect(html).not.toContain("Allow reviewed issue creation");
    expect(
      presentLinearAccount(
        { ...linearSettingsAccount, issueCreateGranted: true },
        linearSettingsAccounts
      ).creation
    ).toBe("Permission granted · issue creation unavailable");
  });
  it("keeps pause/disconnect cleanup visible for disabled and read-only owned accounts", () => {
    const html = renderToStaticMarkup(
      <LinearIntegrationsController
        {...linearSettingsAccounts}
        enabled={false}
        available={false}
        readOnly
        timeZone="UTC"
      />
    );
    expect(html).toContain("Disconnect");
    expect(html).toContain("Pause");
    expect(html).toContain("Synthetic workspace");
    expect(
      presentLinearAccount(
        { ...linearSettingsAccount, state: "paused" },
        { ...linearSettingsAccounts, readOnly: true }
      )
    ).toMatchObject({ status: "Paused", canResume: false });
  });
  it("does not claim a successful fetch at OAuth consent and isolates reconnect copy", () => {
    expect(presentLinearAccount(linearSettingsAccount, linearSettingsAccounts).status).toBe(
      "Needs attention"
    );
    expect(
      presentLinearAccount({ ...linearSettingsAccount, state: null }, linearSettingsAccounts).status
    ).toBe("Awaiting first fetch");
    expect(
      presentLinearAccount(
        { ...linearSettingsAccount, health: "reauthorization_required" },
        linearSettingsAccounts
      )
    ).toMatchObject({ status: "Reconnect needed", canResume: false });
    expect(linearCallbackNotification("wrong_account").message).toContain(
      "same Linear user and workspace"
    );
    expect(linearCallbackNotification("permission_required").message).toContain(
      "Existing accounts were preserved"
    );
    expect(linearCallbackNotification("cancelled").level).toBe("info");
    expect(linearCallbackNotification("connected", true).message).toContain(
      "resource selections were preserved"
    );
  });
  it("distinguishes load failure from no connected accounts", () => {
    const html = renderToStaticMarkup(
      <LinearIntegrationsController
        {...linearSettingsAccounts}
        accounts={[]}
        initialLoadError
        timeZone="UTC"
      />
    );
    expect(html).toContain("accounts could not be loaded");
    expect(html).not.toContain("No Linear accounts connected");
  });
});
