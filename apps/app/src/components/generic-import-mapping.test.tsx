import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { GenericImportMapping, suggestGenericImportMapping } from "./generic-import-mapping";

describe("generic CSV mapping", () => {
  it("suggests only one source column for each supported destination field", () => {
    expect(
      suggestGenericImportMapping(["task_name", "details", "folder", "deadline", "tags"])
    ).toEqual({
      title: "task_name",
      notes: "details",
      list: "folder",
      due_date: "deadline",
      labels: "tags"
    });
  });

  it("renders every source column with text-first mapping controls", () => {
    const html = renderToStaticMarkup(
      <GenericImportMapping
        inspection={{
          headers: ["task_name", "details"],
          samples: [
            {
              line: 2,
              values: { task_name: "Plan launch", details: "Keep it calm" }
            }
          ]
        }}
        value={{ title: "task_name" }}
        onChange={() => undefined}
        onCancel={() => undefined}
        onContinue={() => undefined}
      />
    );

    expect(html).toContain("Map CSV columns");
    expect(html).toContain("Map task_name");
    expect(html).toContain("Plan launch");
    expect(html).toContain("Title (required)");
    expect(html).toContain("1 field mapped.");
  });
});
