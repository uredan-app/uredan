// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  linearSettingsAccount,
  linearSettingsScope,
  linearSettingsCatalog,
  linearTeamId,
  linearOtherTeamId,
  linearLostTeamId,
  linearProjectId
} from "../../../test-fixtures/linear-settings";
import { LinearResourceEditor } from "./linear-resource-editor";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
function checkbox(name: string) {
  const element = [...document.querySelectorAll<HTMLElement>('[role="checkbox"]')].find(
    (node) =>
      node
        .getAttribute("aria-labelledby")
        ?.split(" ")
        .map((id) => document.getElementById(id)?.textContent)
        .join(" ") === name
  );
  expect(element).toBeDefined();
  return element!;
}
function button(name: string) {
  const element = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.textContent?.trim() === name
  );
  expect(element).toBeDefined();
  return element!;
}
async function click(element: HTMLElement) {
  await act(async () => {
    // Happy DOM does not perform native input activation for Base UI's
    // forwarded PointerEvent. Activate its associated input in this DOM suite;
    // real checkbox pointer/keyboard behavior is covered in Storybook/E2E.
    const input =
      element.getAttribute("role") === "checkbox"
        ? element.parentElement?.querySelector<HTMLInputElement>('input[type="checkbox"]')
        : null;
    (input ?? element).click();
  });
}

describe("Linear inline resource editor", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
  const saved = vi.fn();
  const closed = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
    fetch.mockImplementation(async (url, init) =>
      String(url).includes("/catalog")
        ? json(linearSettingsCatalog)
        : init?.method === "PUT"
          ? json({ ...linearSettingsScope, scopeVersion: 2 })
          : json(linearSettingsScope)
    );
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const render = async (props: Partial<Parameters<typeof LinearResourceEditor>[0]> = {}) => {
    await act(async () =>
      root.render(
        <LinearResourceEditor
          account={linearSettingsAccount}
          available
          readOnly={false}
          onSaved={saved}
          onClose={closed}
          {...props}
        />
      )
    );
  };

  it("saves explicit per-team projects and standalone issues with the reviewed version", async () => {
    await render();
    await click(checkbox("Choose specific projects"));
    await click(checkbox("Release planning"));
    await click(checkbox("Include issues without a project"));
    await click(button("Save resources"));
    const write = fetch.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(JSON.parse(write![1]!.body as string)).toEqual({
      expectedScopeVersion: 1,
      expectedGrantRevision: 2,
      selectedScope: {
        teams: [{ teamId: linearTeamId, projectIds: [linearProjectId], includeUnprojected: false }]
      }
    });
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("keeps unavailable selected resources until explicit removal and preserves edits on a stale save", async () => {
    const scope = {
      ...linearSettingsScope,
      selectedScope: {
        teams: [
          ...linearSettingsScope.selectedScope.teams,
          { teamId: linearLostTeamId, projectIds: null, includeUnprojected: true }
        ]
      }
    };
    fetch.mockImplementation(async (url, init) =>
      String(url).includes("/catalog")
        ? json(linearSettingsCatalog)
        : init?.method === "PUT"
          ? json({ error: "private content" }, 409)
          : json(scope)
    );
    await render();
    expect(checkbox("Unavailable selected team").getAttribute("aria-checked")).toBe("true");
    await click(checkbox("Unavailable selected team"));
    await click(checkbox("Product"));
    await click(button("Save resources"));
    expect(checkbox("Product").getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain("This account changed");
    expect(button("Save resources").disabled).toBe(true);
    expect(saved).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("private content");
  });

  it("does not replace unsaved edits when account metadata changes", async () => {
    await render();
    await click(checkbox("Product"));
    const reads = fetch.mock.calls.length;
    await render({ account: { ...linearSettingsAccount, scopeVersion: 2, health: "degraded" } });
    expect(checkbox("Product").getAttribute("aria-checked")).toBe("true");
    expect(fetch).toHaveBeenCalledTimes(reads);
    expect(button("Save resources").disabled).toBe(true);
    expect(container.textContent).toContain("Your edits have been preserved");
  });

  it("keeps read-only choices readable without allowing edits and supplies Escape cancellation", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/catalog")
        ? json(linearSettingsCatalog)
        : json({ ...linearSettingsScope, readOnly: true })
    );
    await render({ readOnly: true });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(checkbox("Engineering").getAttribute("aria-disabled")).toBe("true");
    expect(button("Save resources").disabled).toBe(true);
    await act(async () =>
      container.firstElementChild!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      )
    );
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("rejects changed catalog revisions without accepting or saving their choices", async () => {
    fetch.mockImplementation(async (url) =>
      String(url).includes("/catalog")
        ? json({ ...linearSettingsCatalog, grantRevision: 3 })
        : json(linearSettingsScope)
    );
    await render();
    expect(container.textContent).toContain("This account changed");
    expect(button("Save resources").disabled).toBe(true);
    expect(container.textContent).not.toContain("Product");
    expect(saved).not.toHaveBeenCalled();
  });

  it("does not start a catalog request after the editor was closed during its scope load", async () => {
    let resolve!: (response: Response) => void;
    fetch.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    await render();
    await act(async () => root.render(null));
    await act(async () => resolve(json(linearSettingsScope)));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
  });

  it("preserves selected teams through a narrowed search and avoids duplicate selections", async () => {
    await render();
    fetch.mockResolvedValueOnce(
      json({
        ...linearSettingsCatalog,
        teams: [{ id: linearOtherTeamId, name: "Product", key: "PROD" }]
      })
    );
    const search = document.querySelector<HTMLInputElement>('input[aria-label="Search teams"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "Product");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    );
    expect(checkbox("Engineering").getAttribute("aria-checked")).toBe("true");
    expect(document.querySelectorAll('[role="checkbox"][aria-labelledby$="-label"]')).toHaveLength(
      2
    );
  });
});
