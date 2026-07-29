import type { AuthSession, AuthSessionProvider, AuthUser } from "./types";

export interface MockAuthUserInput extends Partial<Omit<AuthUser, "id" | "email">> {
  id: string;
  email: string;
}

export function createMockAuthSession(input: MockAuthUserInput): AuthSession {
  return {
    user: {
      id: input.id,
      email: input.email,
      name: input.name ?? "Uredan Developer",
      image: input.image ?? null,
      emailVerified: input.emailVerified ?? true
    },
    session: {
      id: `mock-session-${input.id}`,
      expiresAt: null
    }
  };
}

export function createMockAuthProvider(session: AuthSession | null): AuthSessionProvider {
  return {
    async getSession() {
      return session;
    }
  };
}

export function createDevelopmentAuthProvider(
  environment: NodeJS.ProcessEnv = process.env
): AuthSessionProvider | null {
  if (environment.NODE_ENV === "production") {
    return null;
  }

  const id = environment.UREDAN_DEV_AUTH_USER_ID?.trim();
  if (!id) {
    return null;
  }

  return createMockAuthProvider(
    createMockAuthSession({
      id,
      email: environment.UREDAN_DEV_AUTH_EMAIL?.trim() || "dev@uredan.local",
      name: environment.UREDAN_DEV_AUTH_NAME?.trim() || "Uredan Developer"
    })
  );
}
