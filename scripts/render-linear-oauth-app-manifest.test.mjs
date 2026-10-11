import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  renderLinearOAuthAppManifest,
  renderLinearOAuthAppSetupUrl
} from "./render-linear-oauth-app-manifest.mjs";

const script = fileURLToPath(new URL("./render-linear-oauth-app-manifest.mjs", import.meta.url));
const preview = { environment: "preview", origin: "https://synthetic-preview.example" };
const production = { environment: "production", origin: "https://app.uredan.com" };

describe("isolated Linear OAuth application setup", () => {
  it.each([
    ["development", "http://localhost:3000", "Uredan Development"],
    ["development", "https://synthetic-development.example", "Uredan Development"],
    ["preview", preview.origin, "Uredan Preview"],
    ["production", production.origin, "Uredan Production Validation"]
  ])(
    "registers one exact %s callback with private user authorization",
    (environment, origin, name) => {
      const manifest = renderLinearOAuthAppManifest({ environment, origin });
      expect(manifest).toEqual({
        $schema: "https://linear.app/.well-known/oauth-app-manifest.schema.json",
        schemaVersion: "1.0.0",
        distribution: "private",
        developer: { name: "Uredan" },
        oauth: {
          client_name: name,
          client_uri: "https://uredan.com",
          redirect_uris: [`${origin}/api/integrations/linear/callback`],
          grant_types: ["authorization_code"]
        }
      });
      expect(manifest.oauth.client_name).not.toMatch(/linear|https?:\/\//i);
      expect(manifest).not.toHaveProperty("webhook");
      expect(manifest.oauth).not.toHaveProperty("scope");
      expect(manifest.oauth).not.toHaveProperty("client_secret");
    }
  );

  it("uses the accepted HTTPS homepage independently of the local callback", () => {
    const manifest = renderLinearOAuthAppManifest({
      environment: "development",
      origin: "http://localhost:3000"
    });
    expect(new URL(manifest.oauth.client_uri).protocol).toBe("https:");
    expect(manifest.oauth.client_uri).toBe("https://uredan.com");
    expect(manifest.oauth.redirect_uris).toEqual([
      "http://localhost:3000/api/integrations/linear/callback"
    ]);
    expect(manifest.distribution).toBe("private");
  });

  it("requires explicit public installability for multiple synthetic workspaces", () => {
    expect(renderLinearOAuthAppManifest(preview).distribution).toBe("private");
    expect(renderLinearOAuthAppManifest({ ...preview, distribution: "public" }).distribution).toBe(
      "public"
    );
  });

  it("puts only the generated public configuration on Linear's exact setup page", () => {
    const options = { ...preview, distribution: "public" };
    const url = new URL(renderLinearOAuthAppSetupUrl(options));
    expect(url.origin).toBe("https://linear.app");
    expect(url.pathname).toBe("/settings/api/applications/new");
    expect([...url.searchParams.keys()]).toEqual(["manifest"]);
    expect(JSON.parse(url.searchParams.get("manifest"))).toEqual(
      renderLinearOAuthAppManifest(options)
    );
  });

  it.each(["client_secret", "scope", "webhook", "grant_types", "client_name"])(
    "rejects extra provider configuration instead of ignoring it: %s",
    (key) => {
      const options = { ...preview, [key]: "private-secret" };
      expect(() => renderLinearOAuthAppManifest(options)).toThrow(
        /^Only environment, origin and distribution configure the OAuth application\.$/
      );
      expect(() => renderLinearOAuthAppSetupUrl(options)).toThrow(
        /^Only environment, origin and distribution configure the OAuth application\.$/
      );
    }
  );

  it.each([
    "https://app.uredan.com",
    "http://app.uredan.com",
    "https://app.uredan.com:3000",
    "https://app.uredan.com.",
    "https://uredan.com",
    "http://synthetic-preview.example",
    "https://user:private-secret@synthetic-preview.example",
    "https://synthetic-preview.example/path",
    "https://synthetic-preview.example?token=private-secret",
    "https://synthetic-preview.example#private-secret",
    "https://synthetic-preview.example/",
    "https://synthetic-preview.example.",
    "https://SYNTHETIC-preview.example",
    "https://synthetic-preview.example:443",
    " https://synthetic-preview.example",
    "https://synthetic-preview.example\n",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "https://localhost:3000",
    "file:///tmp/private-secret",
    "not-an-origin",
    null,
    undefined,
    { toString: () => preview.origin }
  ])("rejects unsafe or noncanonical preview origins without including inputs: %s", (origin) => {
    expect(() => renderLinearOAuthAppManifest({ ...preview, origin })).toThrow(
      /^Use an exact nonproduction application origin\.$/
    );
  });

  it.each([
    { environment: "unknown" },
    { environment: undefined },
    { distribution: "everyone" },
    { distribution: null }
  ])("rejects unsupported environment/distribution: %j", (changes) => {
    expect(() => renderLinearOAuthAppManifest({ ...preview, ...changes })).toThrow(
      "Choose a development/preview/production environment and private/public distribution."
    );
  });

  it.each([
    "http://app.uredan.com",
    "https://app.uredan.com:3000",
    "https://app.uredan.com:443",
    "https://app.uredan.com.",
    "https://APP.uredan.com",
    "https://app.uredan.com/",
    "https://app.uredan.com/api/integrations/linear/callback",
    "https://app.uredan.com?token=private-secret",
    "https://app.uredan.com#private-secret",
    "https://user:private-secret@app.uredan.com",
    "https://uredan.com",
    preview.origin,
    "http://localhost:3000",
    "https://localhost:3000",
    " https://app.uredan.com",
    "https://app.uredan.com\n",
    null,
    undefined
  ])(
    "rejects every noncanonical or foreign production origin without echoing inputs: %s",
    (origin) => {
      expect(() => renderLinearOAuthAppManifest({ ...production, origin })).toThrow(
        /^Use the exact pinned production application origin\.$/
      );
    }
  );

  it("keeps production configuration public and private by default with separate explicit distribution", () => {
    const manifest = renderLinearOAuthAppManifest(production);
    const url = new URL(renderLinearOAuthAppSetupUrl(production));
    expect(JSON.parse(url.searchParams.get("manifest"))).toEqual(manifest);
    expect(manifest.distribution).toBe("private");
    expect(
      renderLinearOAuthAppManifest({ ...production, distribution: "public" }).distribution
    ).toBe("public");
    for (const field of [
      "client_secret",
      "scope",
      "webhook",
      "grant_types",
      "ownerId",
      "rollout",
      "redirect_uris"
    ])
      expect(() =>
        renderLinearOAuthAppManifest({ ...production, [field]: "private-secret" })
      ).toThrow(/^Only environment, origin and distribution configure the OAuth application\.$/);
    expect(JSON.stringify(manifest)).not.toMatch(
      /private-secret|localhost|client_credentials|enabled|ownerId/
    );
  });

  it("writes JSON and a matching setup URL through the documented CLI", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "uredan-linear-setup-"));
    try {
      for (const format of ["json", "setup-url"]) {
        const output = path.join(folder, `output-${format}`);
        execFileSync(process.execPath, [
          script,
          "--environment",
          preview.environment,
          "--origin",
          preview.origin,
          "--distribution",
          "public",
          "--format",
          format,
          "--output",
          output
        ]);
        const value = await readFile(output, "utf8");
        expect(value.endsWith("\n")).toBe(true);
        const options = { ...preview, distribution: "public" };
        expect(format === "json" ? JSON.parse(value) : value.trim()).toEqual(
          format === "json"
            ? renderLinearOAuthAppManifest(options)
            : renderLinearOAuthAppSetupUrl(options)
        );
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it.each(
    [
      [],
      ["--unknown", "private-secret"],
      ["--origin", preview.origin, "--origin", "private-secret"],
      ["--client-secret", "private-secret"],
      ["--environment", "preview", "--origin"],
      ["--format", "private-secret"]
    ].map((args) => ({ args }))
  )("fails before writing on unsupported/incomplete arguments: %j", ({ args }) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("private-secret");
  });

  it("rejects an unsupported format before creating an otherwise valid output", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "uredan-linear-setup-"));
    const output = path.join(folder, "output.json");
    try {
      const result = spawnSync(
        process.execPath,
        [
          script,
          "--environment",
          "preview",
          "--origin",
          preview.origin,
          "--output",
          output,
          "--format",
          "private-secret"
        ],
        { encoding: "utf8" }
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toBe("Choose json or setup-url output.\n");
      await expect(readFile(output, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("preserves an existing output file and reports no path or secret on failure", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "uredan-linear-setup-"));
    const output = path.join(folder, "private-secret");
    try {
      await writeFile(output, "retained configuration");
      const result = spawnSync(
        process.execPath,
        [script, "--environment", "preview", "--origin", preview.origin, "--output", output],
        { encoding: "utf8" }
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toBe(
        "Manifest output could not be created. Choose a new writable file.\n"
      );
      expect(await readFile(output, "utf8")).toBe("retained configuration");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
