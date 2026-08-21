import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams()
}));

import { GithubIntegrationsController } from "./github-integrations-controller";

describe("GitHub integrations Settings connect action", () => {
  it("uses a native relative same-origin POST for GitHub authorization", () => {
    const html = renderToStaticMarkup(
      <GithubIntegrationsController
        enabled
        available
        readOnly={false}
        installationUrl="https://github.com/apps/uredan-planner/installations/new"
        accounts={[]}
      />
    );

    expect(html).toContain('<form action="/api/integrations/github/connect" method="post">');
    expect(html).toContain("Connect GitHub");
  });
});
