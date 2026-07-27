import { AuthConfigurationError } from "./types";

export interface NeonAuthConfiguration {
  baseUrl: string;
  cookieSecret: string;
}

export function readNeonAuthConfiguration(
  environment: NodeJS.ProcessEnv = process.env
): NeonAuthConfiguration | null {
  const baseUrl = environment.NEON_AUTH_BASE_URL?.trim();
  const cookieSecret = environment.NEON_AUTH_COOKIE_SECRET?.trim();

  if (!baseUrl && !cookieSecret) {
    return null;
  }

  if (!baseUrl || !cookieSecret) {
    throw new AuthConfigurationError(
      "NEON_AUTH_BASE_URL and NEON_AUTH_COOKIE_SECRET must be configured together."
    );
  }

  let parsedBaseUrl: URL;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    throw new AuthConfigurationError("NEON_AUTH_BASE_URL must be a valid URL.");
  }

  if (parsedBaseUrl.protocol !== "https:" && parsedBaseUrl.hostname !== "localhost") {
    throw new AuthConfigurationError("NEON_AUTH_BASE_URL must use HTTPS outside localhost.");
  }

  if (cookieSecret.length < 32) {
    throw new AuthConfigurationError(
      "NEON_AUTH_COOKIE_SECRET must contain at least 32 characters."
    );
  }

  return { baseUrl: parsedBaseUrl.toString(), cookieSecret };
}

export function isNeonAuthConfigured(environment: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(environment.NEON_AUTH_BASE_URL && environment.NEON_AUTH_COOKIE_SECRET);
}
