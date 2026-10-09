import type { Page } from "@playwright/test";
import { linearAvailableFixture, linearAvailableIds as f } from "../test-fixtures/linear-available";
import { setup } from "./fixture";

export const panelIds = {
  workspace: "b1000000-0000-4000-8000-000000000001",
  team: "b1000000-0000-4000-8000-000000000002",
  account: "b1000000-0000-4000-8000-000000000003",
  unavailableAccount: "b1000000-0000-4000-8000-000000000004"
};

/** Intercept only provider projections; both hosts and their client hooks are real. */
export async function setupPanel(page: Page) {
  const browses: URLSearchParams[] = [];
  const available = linearAvailableFixture();
  const workspace = { id: panelIds.workspace, name: "Other workspace" };
  const team = { id: panelIds.team, key: "OTH", name: "Other team" };
  available.items[1] = {
    ...available.items[1]!,
    workspace,
    teams: [team],
    accountLabels: ["Other account"],
    externalUrl: "https://linear.app/other/project/planner-improvements/overview"
  };
  available.facets.workspaces.push(workspace);
  available.facets.teams.push({ ...team, workspaceId: workspace.id });
  available.facets.projects[0]!.workspaceId = workspace.id;
  const accounts = [
    ...available.facets.accounts,
    {
      connectionId: panelIds.account,
      workspaceId: workspace.id,
      label: "Other account",
      state: "healthy" as const
    },
    {
      connectionId: panelIds.unavailableAccount,
      workspaceId: f.workspace,
      label: "Unavailable account",
      state: "degraded" as const
    }
  ];
  const fixture = await setup(page, {
    githubSourcesConfigured: true,
    available(query, capturedItemId) {
      browses.push(query);
      return {
        ...available,
        nextCursor: null,
        facets: { ...available.facets, accounts },
        items: available.items.filter((item) => {
          const connection = item.id === f.issue ? f.account : panelIds.account;
          return (
            (!query.has("workspaceId") || query.get("workspaceId") === item.workspace.id) &&
            (!query.has("connectionId") || query.get("connectionId") === connection) &&
            (!query.has("itemKind") || query.get("itemKind") === item.itemKind) &&
            (!query.has("query") ||
              `${item.title} ${item.identifier ?? ""}`
                .toLowerCase()
                .includes(query.get("query")!.toLowerCase())) &&
            item.id !== capturedItemId
          );
        })
      };
    }
  });
  return { ...fixture, browses };
}
