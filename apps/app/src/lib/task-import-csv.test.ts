import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  UREDAN_IMPORT_TEMPLATE,
  TASK_IMPORT_MAX_BYTES,
  TASK_IMPORT_MAX_NORMALIZED_BYTES,
  TaskImportFileError,
  inspectGenericTaskImportFile,
  inspectGenericTaskImportCsv,
  parseTaskImportCsv,
  prepareTaskImportFiles
} from "./task-import-csv";

describe("task import CSV adapter", () => {
  it("maps the documented Uredan CSV shape into canonical candidate rows", () => {
    const result = parseTaskImportCsv({
      source: "uredan_csv",
      fileName: "uredan.csv",
      text: `\uFEFFsource_id,title,notes,list,planned_date,backlog_week,due_date,due_time,priority,completed,labels,checklist,recurrence
source-1,"Plan, then act","First line
Second line",Planning,2026-08-03,,2026-08-04,09:30,high,true,focus|weekly,"Review|Choose",weekly:1:1|3`
    });

    expect(result.rows).toEqual([
      {
        sourceRow: 1,
        sourceId: "source-1",
        title: "Plan, then act",
        notes: "First line\nSecond line",
        listName: "Planning",
        placement: { kind: "planned_day", date: "2026-08-03" },
        dueDate: "2026-08-04",
        dueTime: "09:30",
        priority: "high",
        completed: true,
        labelNames: ["focus", "weekly"],
        checklistTitles: ["Review", "Choose"],
        recurrence: {
          kind: "weekly",
          interval: 1,
          weekdays: [1, 3],
          endsOn: null
        },
        warnings: []
      }
    ]);
    expect(result.origins[1]).toEqual({ fileName: "uredan.csv", line: 2 });
  });

  it("maps Todoist projects, direct subtasks, labels, dates, and unsupported data visibly", () => {
    const result = parseTaskImportCsv({
      source: "todoist_csv",
      fileName: "Launch.csv",
      text: `TYPE,CONTENT,DESCRIPTION,PRIORITY,INDENT,AUTHOR,RESPONSIBLE,DATE,DATE_LANG,TIMEZONE,DURATION,DURATION_UNIT,DEADLINE
section,Delivery,,,,,,,,,,
task,Prepare launch @focus,Main notes,1,1,Alex (7),Ada (42),2026-08-03 10:30,en,Europe/Zagreb,45,minute,2026-08-04 09:00
task,Review checklist,,4,2,,,,,,,
note,Keep the launch calm,,,,,,,,,,
task,Deep child,,3,3,,,every day,en,Europe/Zagreb,,,`
    });

    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      sourceRow: 1,
      title: "Prepare launch",
      notes: "Main notes\n\nTodoist section: Delivery\n\nTodoist comment:\nKeep the launch calm",
      listName: "Launch",
      placement: { kind: "planned_day", date: "2026-08-03" },
      dueDate: "2026-08-04",
      dueTime: "09:00",
      priority: "high",
      labelNames: ["focus"],
      checklistTitles: ["Review checklist"]
    });
    expect(result.rows[0]?.warnings.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "planned_time_not_mapped",
        "owner_not_mapped",
        "assignee_not_mapped",
        "duration_not_mapped",
        "section_preserved_in_notes",
        "subtask_mapped_to_checklist",
        "comment_preserved_in_notes"
      ])
    );
    expect(result.rows[1]).toMatchObject({
      sourceRow: 2,
      title: "Deep child",
      priority: "low",
      recurrence: { kind: "daily", interval: 1, endsOn: null }
    });
    expect(result.rows[1]?.warnings.map(({ code }) => code)).toContain("hierarchy_flattened");
    expect(result.origins[2]).toEqual({ fileName: "Launch.csv", line: 6 });
  });

  it("accepts semicolon-delimited UTF-8 and keeps the downloadable template parseable", () => {
    const semicolon = parseTaskImportCsv({
      source: "uredan_csv",
      fileName: "tasks.csv",
      text: "title;notes;priority\nOne;Calm note;low"
    });
    expect(semicolon.rows[0]).toMatchObject({
      title: "One",
      notes: "Calm note",
      priority: "low"
    });

    const template = parseTaskImportCsv({
      source: "uredan_csv",
      fileName: "uredan-import-template.csv",
      text: UREDAN_IMPORT_TEMPLATE
    });
    expect(template.rows).toHaveLength(1);
    expect(template.rows[0]?.title).toBe("Plan the week");
  });

  it("inspects and explicitly maps arbitrary CSV headings without silently dropping data", () => {
    const text = `Task name,Details,Folder,When,Context,Private URL
Plan launch,Keep it calm,Work,2026-08-03,focus,https://example.test/private`;
    expect(
      inspectGenericTaskImportCsv({
        fileName: "other-planner.csv",
        text
      })
    ).toEqual({
      headers: ["task_name", "details", "folder", "when", "context", "private_url"],
      samples: [
        {
          line: 2,
          values: {
            task_name: "Plan launch",
            details: "Keep it calm",
            folder: "Work",
            when: "2026-08-03",
            context: "focus",
            private_url: "https://example.test/private"
          }
        }
      ]
    });

    const parsed = parseTaskImportCsv({
      source: "generic_csv",
      fileName: "other-planner.csv",
      text,
      mapping: {
        title: "Task name",
        notes: "Details",
        list: "Folder",
        due_date: "When",
        labels: "Context"
      }
    });
    expect(parsed.rows).toEqual([
      expect.objectContaining({
        sourceRow: 1,
        title: "Plan launch",
        notes: "Keep it calm",
        listName: "Work",
        dueDate: "2026-08-03",
        labelNames: ["focus"],
        warnings: [
          {
            code: "unmapped_columns",
            message: "1 unmapped CSV field has data that will not be imported."
          }
        ]
      })
    ]);
  });

  it("requires one unique title mapping for generic CSV", () => {
    const input = {
      source: "generic_csv" as const,
      fileName: "generic.csv",
      text: "Name,Notes\nOne,Two"
    };
    expect(() => parseTaskImportCsv(input)).toThrow("contains each task title");
    expect(() =>
      parseTaskImportCsv({
        ...input,
        mapping: { title: "Name", notes: "Name" }
      })
    ).toThrow("only one Uredan field");
    expect(() =>
      parseTaskImportCsv({
        ...input,
        mapping: { title: "Missing" }
      })
    ).toThrow("no longer available");
  });

  it("validates and decodes a generic CSV before showing its mapping", async () => {
    await expect(
      inspectGenericTaskImportFile({
        file: new File(["Name,Details\nOne,Two"], "generic.csv")
      })
    ).resolves.toMatchObject({
      headers: ["name", "details"]
    });
    await expect(
      inspectGenericTaskImportFile({
        file: new File([new Uint8Array([0xff])], "invalid.csv")
      })
    ).rejects.toMatchObject({ code: "invalid_encoding" });
  });

  it("reports populated unsupported fields and rejects ambiguous row shapes", () => {
    const unsupported = parseTaskImportCsv({
      source: "uredan_csv",
      fileName: "extra.csv",
      text: "title,attachment\nKeep text,https://example.test/private"
    });
    expect(unsupported.rows[0]?.warnings).toEqual([
      {
        code: "unsupported_columns",
        message: "1 unsupported CSV field has data that will not be imported."
      }
    ]);

    expect(() =>
      parseTaskImportCsv({
        source: "todoist_csv",
        fileName: "wrong-type.csv",
        text: "TYPE,CONTENT\nTask,Case-sensitive type"
      })
    ).toThrow("unsupported TYPE");
    expect(() =>
      parseTaskImportCsv({
        source: "uredan_csv",
        fileName: "extra-cell.csv",
        text: "title,notes\nOne,Two,Three"
      })
    ).toThrow("more values than the header");
  });

  it("rejects malformed, mismatched, empty, and over-limit input before network use", async () => {
    expect(() =>
      parseTaskImportCsv({
        source: "todoist_csv",
        fileName: "wrong.csv",
        text: "title\nNot Todoist"
      })
    ).toThrowError(TaskImportFileError);
    expect(() =>
      parseTaskImportCsv({
        source: "uredan_csv",
        fileName: "broken.csv",
        text: 'title\n"Unclosed'
      })
    ).toThrow("unclosed quoted field");
    expect(() =>
      parseTaskImportCsv({
        source: "uredan_csv",
        fileName: "empty.csv",
        text: "title\n"
      })
    ).toThrow("does not contain any task rows");

    const oversized = new File([new Uint8Array(TASK_IMPORT_MAX_BYTES + 1)], "large.csv");
    await expect(
      prepareTaskImportFiles({ files: [oversized], source: "uredan_csv" })
    ).rejects.toMatchObject({ code: "too_large" });

    const oversizedPreview = new File(
      [`title,notes\nLarge preview,"${"é".repeat(TASK_IMPORT_MAX_NORMALIZED_BYTES / 2 + 1)}"`],
      "large-preview.csv"
    );
    await expect(
      prepareTaskImportFiles({ files: [oversizedPreview], source: "uredan_csv" })
    ).rejects.toMatchObject({ code: "preview_too_large" });

    const tooManyRows = `title\n${Array.from({ length: 5001 }, (_, index) => `Task ${index}`).join(
      "\n"
    )}`;
    expect(() =>
      parseTaskImportCsv({
        source: "uredan_csv",
        fileName: "many.csv",
        text: tooManyRows
      })
    ).toThrow("at most 5,000 tasks");
  });

  it("uses SHA-256 and a content-stable aggregate fingerprint for multiple Todoist files", async () => {
    const first = new File(["TYPE,CONTENT\n" + "task,First"], "A.csv", {
      type: "text/csv"
    });
    const second = new File(["TYPE,CONTENT\n" + "task,Second"], "B.csv", {
      type: "text/csv"
    });

    const single = await prepareTaskImportFiles({
      files: [first],
      source: "todoist_csv"
    });
    expect(single.sourceFingerprint).toBe(
      createHash("sha256")
        .update(new Uint8Array(await first.arrayBuffer()))
        .digest("hex")
    );

    const forward = await prepareTaskImportFiles({
      files: [first, second],
      source: "todoist_csv"
    });
    const reverse = await prepareTaskImportFiles({
      files: [second, first],
      source: "todoist_csv"
    });
    expect(forward.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(reverse.sourceFingerprint).toBe(forward.sourceFingerprint);
    expect(forward.rows.map(({ title }) => title)).toEqual(["First", "Second"]);
    expect(reverse.rows.map(({ title }) => title)).toEqual(["Second", "First"]);
  });

  it("binds generic CSV fingerprints to the reviewed column mapping", async () => {
    const file = new File(["Name,Details\nFirst,Second"], "generic.csv", {
      type: "text/csv"
    });
    const notesMapping = await prepareTaskImportFiles({
      files: [file],
      source: "generic_csv",
      mapping: { title: "Name", notes: "Details" }
    });
    const listMapping = await prepareTaskImportFiles({
      files: [file],
      source: "generic_csv",
      mapping: { title: "Name", list: "Details" }
    });

    expect(notesMapping.mappingVersion).toBe("v2");
    expect(notesMapping.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(listMapping.sourceFingerprint).not.toBe(notesMapping.sourceFingerprint);
    expect(notesMapping.rows[0]).toMatchObject({ title: "First", notes: "Second" });
    expect(listMapping.rows[0]).toMatchObject({ title: "First", listName: "Second" });
  });
});
