import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ListLabelManager, type ListLabelManagerLabel } from "./list-label-manager";

const activeLabel: ListLabelManagerLabel = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Review",
  colorToken: "teal",
  archived: false,
  version: 2
};

const archivedLabel: ListLabelManagerLabel = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Waiting",
  colorToken: "rose",
  archived: true,
  version: 3
};

function renderManager(
  labels: readonly ListLabelManagerLabel[],
  options: { disabled?: boolean; disabledReason?: string; error?: string; loading?: boolean } = {}
) {
  return renderToStaticMarkup(
    <ListLabelManager
      listName="Client launch"
      labels={labels}
      {...options}
      onClose={vi.fn()}
      onCreate={vi.fn(async (name, colorToken) => ({
        ...activeLabel,
        name,
        colorToken
      }))}
      onRename={vi.fn(async () => undefined)}
      onSetColor={vi.fn(async () => undefined)}
      onSetIcon={vi.fn(async () => undefined)}
      onSetCustomIcon={vi.fn(async () => undefined)}
      onArchive={vi.fn(async () => undefined)}
      onRestore={vi.fn(async () => undefined)}
      onRemove={vi.fn(async () => undefined)}
    />
  );
}

describe("ListLabelManager", () => {
  it("makes an empty List's scoped-label creation path explicit", () => {
    const html = renderManager([]);

    expect(html).toContain("Client launch labels");
    expect(html).toContain("Only tasks in Client launch can use these labels.");
    expect(html).toContain("No labels in this List yet.");
    expect(html).toContain('aria-label="New label color"');
    expect(html).toContain("Create label");
  });

  it("keeps active and archived labels visible while mutations are unavailable", () => {
    const html = renderManager([activeLabel, archivedLabel], {
      disabled: true,
      disabledReason: "Connect to the internet to change List labels.",
      error: "The latest catalog could not be loaded."
    });

    expect(html).toContain("Review");
    expect(html).toContain("Waiting");
    expect(html).toContain('aria-label="Manage Review"');
    expect(html).toContain("Restore");
    expect(html).toContain("Delete permanently");
    expect(html).toContain("Connect to the internet to change List labels.");
    expect(html).toContain("The latest catalog could not be loaded.");
    expect(html).toContain("disabled");
  });
});
