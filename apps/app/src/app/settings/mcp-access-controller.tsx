"use client";

import { useRef, useState } from "react";

import {
  McpAccessSection,
  mcpScopes,
  type McpConnection,
  type McpScope
} from "./mcp-access-section";

export type McpGrantConnectionData = {
  id: string;
  /** User-safe display text such as a registered client name; never a provider client ID. */
  name: string;
  scopes: string[];
  connectedAt: string | null;
  lastUsedAt: string | null;
};

export type McpAccessControllerProps = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  endpoint: string;
  initialConnections: McpGrantConnectionData[];
  managementEndpoint: string;
  timeZone: string;
};

const knownScopes = new Set<string>(mcpScopes);
const connectionKeys = new Set(["id", "name", "scopes", "connectedAt", "lastUsedAt"]);
const grantIdPattern = /^mcp_[A-Za-z0-9_-]{43}$/;
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function hasUnsafeDisplayText(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0)!;
    return (
      codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0x200b && codePoint <= 0x200f) ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2060 && codePoint <= 0x206f)
    );
  });
}

function isIsoDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 64 &&
    isoTimestampPattern.test(value) &&
    Number.isFinite(new Date(value).valueOf()) &&
    new Date(value).toISOString() === value
  );
}

function parseConnection(value: unknown): McpConnection {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Invalid MCP connection.");
  }

  const candidate = value as Record<string, unknown>;
  if (
    Object.keys(candidate).length !== connectionKeys.size ||
    Object.keys(candidate).some((key) => !connectionKeys.has(key)) ||
    typeof candidate.id !== "string" ||
    !grantIdPattern.test(candidate.id) ||
    typeof candidate.name !== "string" ||
    candidate.name.trim() !== candidate.name ||
    candidate.name.length < 1 ||
    candidate.name.length > 160 ||
    hasUnsafeDisplayText(candidate.name) ||
    !Array.isArray(candidate.scopes) ||
    candidate.scopes.length < 1 ||
    candidate.scopes.length > mcpScopes.length ||
    !candidate.scopes.every((scope) => typeof scope === "string" && knownScopes.has(scope)) ||
    (candidate.connectedAt !== null && !isIsoDate(candidate.connectedAt)) ||
    (candidate.lastUsedAt !== null && !isIsoDate(candidate.lastUsedAt))
  ) {
    throw new TypeError("Invalid MCP connection.");
  }

  const rawScopes = candidate.scopes as McpScope[];
  const connectedAt = candidate.connectedAt as string | null;
  const lastUsedAt = candidate.lastUsedAt as string | null;
  const scopes = [...new Set(rawScopes)];
  if (scopes.length !== rawScopes.length) {
    throw new TypeError("Invalid MCP connection.");
  }
  if (
    connectedAt !== null &&
    lastUsedAt !== null &&
    new Date(lastUsedAt).valueOf() < new Date(connectedAt).valueOf()
  ) {
    throw new TypeError("Invalid MCP connection.");
  }

  return {
    id: candidate.id,
    clientLabel: candidate.name,
    scopes,
    connectedAt,
    lastUsedAt
  };
}

export function parseMcpConnections(value: unknown): McpConnection[] {
  if (!Array.isArray(value)) throw new TypeError("Invalid MCP connections.");
  const connections = value.map(parseConnection);
  if (new Set(connections.map((connection) => connection.id)).size !== connections.length) {
    throw new TypeError("Invalid MCP connections.");
  }
  return connections;
}

export function parseMcpConnectionsResponse(value: unknown): McpConnection[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Invalid MCP connections response.");
  }
  const candidate = value as Record<string, unknown>;
  if (Object.keys(candidate).length !== 1 || !Object.hasOwn(candidate, "connections")) {
    throw new TypeError("Invalid MCP connections response.");
  }
  return parseMcpConnections(candidate.connections);
}

export function safeMcpManagementEndpoint(value: string): string | null {
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    !/^\/[a-z0-9/_-]+$/i.test(value) ||
    value.includes("?") ||
    value.includes("#")
  ) {
    return null;
  }

  const endpoint = value.replace(/\/+$/, "");
  return endpoint.length > 1 ? endpoint : null;
}

export function safeCanonicalMcpEndpoint(value: string): string | null {
  try {
    const endpoint = new URL(value);
    const localHttpHost = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
    if (
      !["http:", "https:"].includes(endpoint.protocol) ||
      (endpoint.protocol === "http:" && !localHttpHost) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.pathname !== "/mcp"
    ) {
      return null;
    }
    return endpoint.toString();
  } catch {
    return null;
  }
}

type InitialConnectionsState = {
  connections: McpConnection[];
  status: "ready" | "error";
};

function initialConnectionsState(value: unknown): InitialConnectionsState {
  try {
    return { connections: parseMcpConnections(value), status: "ready" };
  } catch {
    return { connections: [], status: "error" };
  }
}

export function McpAccessController({
  enabled,
  available,
  readOnly,
  endpoint,
  initialConnections,
  managementEndpoint,
  timeZone
}: McpAccessControllerProps) {
  const [{ connections: initial, status: initialStatus }] = useState(() =>
    initialConnectionsState(initialConnections)
  );
  const [connections, setConnections] = useState(initial);
  const [connectionsStatus, setConnectionsStatus] = useState<"loading" | "ready" | "error">(
    initialStatus
  );
  const refreshVersionRef = useRef(0);
  const canonicalEndpoint = safeCanonicalMcpEndpoint(endpoint);
  const safeManagementEndpoint = safeMcpManagementEndpoint(managementEndpoint);
  const unavailable = !available || !canonicalEndpoint || !safeManagementEndpoint;

  async function reloadConnections() {
    if (!enabled || unavailable || !safeManagementEndpoint) return;
    const refreshVersion = refreshVersionRef.current + 1;
    refreshVersionRef.current = refreshVersion;
    setConnectionsStatus("loading");
    try {
      const response = await fetch(safeManagementEndpoint, {
        method: "GET",
        headers: {
          accept: "application/json",
          "x-uredan-settings-request": "mcp-grants"
        },
        credentials: "same-origin",
        cache: "no-store"
      });
      if (!response.ok) throw new Error("Connection refresh failed.");
      const nextConnections = parseMcpConnectionsResponse(await response.json());
      if (refreshVersionRef.current !== refreshVersion) return;
      setConnections(nextConnections);
      setConnectionsStatus("ready");
    } catch {
      if (refreshVersionRef.current !== refreshVersion) return;
      setConnectionsStatus("error");
    }
  }

  async function disconnectConnection(connection: McpConnection) {
    if (!enabled || unavailable || !safeManagementEndpoint) {
      throw new Error("Connection management is unavailable.");
    }

    const response = await fetch(`${safeManagementEndpoint}/${encodeURIComponent(connection.id)}`, {
      method: "DELETE",
      headers: {
        accept: "application/json",
        "x-uredan-settings-request": "mcp-grants"
      },
      credentials: "same-origin"
    });
    if (response.status !== 204) throw new Error("Connection revocation failed.");
    refreshVersionRef.current += 1;
    setConnections((current) => current.filter((item) => item.id !== connection.id));
    setConnectionsStatus("ready");
  }

  return (
    <McpAccessSection
      enabled={enabled}
      unavailable={unavailable}
      readOnly={readOnly}
      endpoint={canonicalEndpoint ?? ""}
      timeZone={timeZone}
      connections={connections}
      connectionsStatus={connectionsStatus}
      onRetryConnections={() => void reloadConnections()}
      onDisconnect={disconnectConnection}
    />
  );
}
